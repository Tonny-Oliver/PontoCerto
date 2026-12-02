import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  deleteUser,
  getAdditionalUserInfo,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  User,
} from 'firebase/auth';
import {
  AlertCircle,
  CalendarDays,
  Check,
  CheckCircle2,
  Copy,
  Download,
  Eraser,
  Eye,
  EyeOff,
  FileSpreadsheet,
  FileText,
  Filter,
  Layers,
  Lock,
  LogOut,
  Pencil,
  Plus,
  Save,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import {
  auth,
  formatSupervisorIdentifier,
  googleProvider,
  resolveSupervisorAuthEmail,
} from '../firebase';
import {
  EmployeeScheduleRecord,
  ParsedMonthBlock,
  ParsedSheetResult,
  SCHEDULE_CODE_CYCLE,
  SCHEDULE_DAY_META,
  ScheduleDayCode,
} from '../types/schedule';
import {
  batchClearSchedulesDays,
  checkIsSupervisor,
  deleteEmployeeSchedule,
  isBootstrappedSupervisor,
  isGoogleAccountUser,
  publishMultiMonthSchedules,
  removeSupervisorAdmin,
  saveEmployeeSchedule,
  subscribeAdmins,
  SupervisorAdminRecord,
} from '../utils/scheduleService';
import {
  buildScheduleDocId,
  downloadStandardCsvTemplate,
  downloadStandardExcelTemplate,
  getDaysInMonth,
  normalizeEmployeeName,
  parseScheduleSpreadsheet,
  rebuildMonthBlockForYear,
  sanitizeField,
} from '../utils/scheduleSpreadsheet';
import { exportScheduleToPdf } from '../utils/schedulePdfExport';
import { exportIndividualTimecardsToPdf } from '../utils/timecardPdfExport';
import { getTodayISO } from '../utils/timeRules';
import { AdminScheduleDashboard } from './AdminScheduleDashboard';
import { SuperAdminHolidayPanel } from './SuperAdminHolidayPanel';
import { TeamRulesAndGeneratorPanel } from './TeamRulesAndGeneratorPanel';

const WEEKDAY_LETTERS = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'];
const WEEKDAY_HEADERS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const TEAM_FILTER_ALL = '__ALL__';
const TEAM_FILTER_NONE = '__NONE__';

interface SupervisorSchedulePanelProps {
  year: number;
  month: number; // 0-based
  monthKey: string;
  monthTitle: string;
  schedules: EmployeeScheduleRecord[];
  loadingSchedules: boolean;
  onSelectEmployeePreview: (normalizedName: string) => void;
  onSelectMonth?: (year: number, monthZeroBased: number) => void;
}

export const SupervisorSchedulePanel: React.FC<SupervisorSchedulePanelProps> = ({
  year,
  month,
  monthKey,
  monthTitle,
  schedules,
  loadingSchedules,
  onSelectEmployeePreview,
  onSelectMonth,
}) => {
  const [user, setUser] = useState<User | null>(auth.currentUser);
  const [authReady, setAuthReady] = useState(false);
  const [isSupervisor, setIsSupervisor] = useState(false);
  const [checkingRole, setCheckingRole] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const [signingIn, setSigningIn] = useState(false);
  const [signingInGoogle, setSigningInGoogle] = useState(false);
  const handlingGoogleSignInRef = useRef(false);

  // Username + Password login form state
  const [usernameInput, setUsernameInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // Existing delegated supervisors (new admin registration is currently locked)
  const [admins, setAdmins] = useState<SupervisorAdminRecord[]>([]);
  const [removingAdminUid, setRemovingAdminUid] = useState<string | null>(null);

  // Import state (supports multiple sheets and multiple months detected from the spreadsheet)
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [importFileName, setImportFileName] = useState<string>('');
  const [parsedSheets, setParsedSheets] = useState<ParsedSheetResult[] | null>(null);
  const [selectedSheetIndexes, setSelectedSheetIndexes] = useState<number[]>([]);
  const [isSelectingSheets, setIsSelectingSheets] = useState<boolean>(false);
  const [parsedMonths, setParsedMonths] = useState<ParsedMonthBlock[] | null>(null);
  const [blockGroupInputs, setBlockGroupInputs] = useState<Record<string, string>>({});
  const [selectedImportIndexes, setSelectedImportIndexes] = useState<number[]>([]);
  const [activePreviewIdx, setActivePreviewIdx] = useState<number>(0);
  const [parseWarnings, setParseWarnings] = useState<string[]>([]);
  const [parseError, setParseError] = useState<string | null>(null);
  const [publishingImport, setPublishingImport] = useState(false);

  // Admin-only team filter state
  const [teamFilter, setTeamFilter] = useState<string>(TEAM_FILTER_ALL);

  // Manual add form state
  const [newName, setNewName] = useState('');
  const [newDepartment, setNewDepartment] = useState('');
  const [newShift, setNewShift] = useState('');
  const [addingEmployee, setAddingEmployee] = useState(false);

  // Edit employee modal state
  const [editingEmployee, setEditingEmployee] = useState<{
    id: string;
    monthKey: string;
    employeeName: string;
    department: string;
    shift: string;
    days: Record<string, ScheduleDayCode>;
  } | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const [showCopyFromPicker, setShowCopyFromPicker] = useState(false);
  const [copyFromSearch, setCopyFromSearch] = useState('');
  const [copiedFromNotice, setCopiedFromNotice] = useState<string | null>(null);

  // Inline edits map: scheduleId -> updated days map
  const [draftDaysMap, setDraftDaysMap] = useState<
    Record<string, Record<string, ScheduleDayCode>>
  >({});
  const [savingIds, setSavingIds] = useState<Record<string, boolean>>({});
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmClearFiltered, setConfirmClearFiltered] = useState(false);
  const [clearingFiltered, setClearingFiltered] = useState(false);
  const [showTeamRulesModal, setShowTeamRulesModal] = useState(false);
  const [exportingPdf, setExportingPdf] = useState<boolean>(false);
  const [exportingTimecardsPdf, setExportingTimecardsPdf] = useState<boolean>(false);

  // Feedback toast/banner
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  const isMainAdmin = isBootstrappedSupervisor(user);
  const totalDays = useMemo(() => getDaysInMonth(year, month), [year, month]);
  const firstWeekday = useMemo(() => new Date(year, month, 1).getDay(), [year, month]);
  const trailingEmptyDays = useMemo(
    () => (7 - ((firstWeekday + totalDays) % 7)) % 7,
    [firstWeekday, totalDays]
  );
  const todayISO = getTodayISO();

  const monthDaysInfo = useMemo(() => {
    const monthStr = String(month + 1).padStart(2, '0');
    return Array.from({ length: totalDays }, (_, idx) => {
      const day = idx + 1;
      const dayStr = String(day).padStart(2, '0');
      const iso = `${year}-${monthStr}-${dayStr}`;
      const weekday = new Date(year, month, day).getDay();
      return {
        day,
        key: String(day),
        label: dayStr,
        iso,
        isToday: iso === todayISO,
        weekday,
        weekdayLetter: WEEKDAY_LETTERS[weekday],
        isSunday: weekday === 0,
      };
    });
  }, [year, month, totalDays, todayISO]);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (currentUser) => {
      if (handlingGoogleSignInRef.current) {
        return;
      }
      setAuthReady(true);
      setCheckingRole(true);
      if (currentUser) {
        const googleUser = isGoogleAccountUser(currentUser);
        const allowed = await checkIsSupervisor(currentUser);
        if (!allowed) {
          setIsSupervisor(false);
          setUser(null);
          setAuthError(
            googleUser
              ? 'Acesso negado. Apenas a conta Google do administrador já cadastrado pode entrar.'
              : 'Acesso não autorizado. O cadastro de novos administradores está desativado no momento.'
          );
          try {
            await signOut(auth);
          } catch {
            // Ignore sign-out cleanup error
          }
          setCheckingRole(false);
          return;
        }
        setUser(currentUser);
        setIsSupervisor(true);
      } else {
        setUser(null);
        setIsSupervisor(false);
      }
      setCheckingRole(false);
    });
    return unsub;
  }, []);

  useEffect(() => {
    if (!isMainAdmin) {
      setAdmins([]);
      return;
    }
    const unsub = subscribeAdmins(
      (list) => setAdmins(list),
      () => {
        // Non-blocking error; admin still has full access to schedules
      }
    );
    return unsub;
  }, [isMainAdmin]);

  // Reset pending manual edits and team filter when changing month (keep active spreadsheet preview intact)
  useEffect(() => {
    setDraftDaysMap({});
    setConfirmDeleteId(null);
    setConfirmClearFiltered(false);
    setEditingEmployee(null);
    setTeamFilter(TEAM_FILTER_ALL);
  }, [monthKey]);

  useEffect(() => {
    setConfirmClearFiltered(false);
  }, [teamFilter]);

  const { teamOptions, unassignedCount, knownGroupNames } = useMemo(() => {
    const counts = new Map<string, number>();
    let unassigned = 0;

    for (const item of schedules) {
      const group = item.department.trim();
      if (!group) {
        unassigned++;
      } else {
        counts.set(group, (counts.get(group) ?? 0) + 1);
      }
    }

    const options = Array.from(counts.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));

    const allNames = new Set<string>(options.map((o) => o.name));
    if (parsedMonths) {
      for (const block of parsedMonths) {
        for (const row of block.rows) {
          const g = row.department.trim();
          if (g) allNames.add(g);
        }
      }
    }

    return {
      teamOptions: options,
      unassignedCount: unassigned,
      knownGroupNames: Array.from(allNames).sort((a, b) => a.localeCompare(b, 'pt-BR')),
    };
  }, [schedules, parsedMonths]);

  // Reset team filter automatically if the currently filtered team no longer has rows
  useEffect(() => {
    if (teamFilter === TEAM_FILTER_ALL) return;
    if (teamFilter === TEAM_FILTER_NONE) {
      if (unassignedCount === 0) setTeamFilter(TEAM_FILTER_ALL);
      return;
    }
    const stillExists = teamOptions.some((t) => t.name === teamFilter);
    if (!stillExists) {
      setTeamFilter(TEAM_FILTER_ALL);
    }
  }, [teamFilter, teamOptions, unassignedCount]);

  const filteredSchedules = useMemo(() => {
    if (teamFilter === TEAM_FILTER_ALL) return schedules;
    if (teamFilter === TEAM_FILTER_NONE) {
      return schedules.filter((item) => !item.department.trim());
    }
    return schedules.filter((item) => item.department.trim() === teamFilter);
  }, [schedules, teamFilter]);

  const activeTeamFilterLabel =
    teamFilter === TEAM_FILTER_ALL
      ? undefined
      : teamFilter === TEAM_FILTER_NONE
        ? 'Sem equipe'
        : teamFilter;

  const existingIdsSet = useMemo(
    () => new Set(schedules.map((item) => item.id)),
    [schedules]
  );

  const dirtyIds = useMemo(() => Object.keys(draftDaysMap), [draftDaysMap]);

  const copyFromCandidates = useMemo(() => {
    if (!editingEmployee) return [];
    const queryNorm = normalizeEmployeeName(copyFromSearch);
    return schedules.filter((item) => {
      if (item.id === editingEmployee.id) return false;
      if (!queryNorm) return true;
      return (
        item.normalizedName.includes(queryNorm) ||
        normalizeEmployeeName(item.department).includes(queryNorm)
      );
    });
  }, [schedules, editingEmployee, copyFromSearch]);

  const handlePasswordSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);

    const email = resolveSupervisorAuthEmail(usernameInput);
    if (!email || !passwordInput) {
      setAuthError('Informe o usuário e a senha para entrar.');
      return;
    }

    setSigningIn(true);
    try {
      await signInWithEmailAndPassword(auth, email, passwordInput);
      setPasswordInput('');
    } catch (err: unknown) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: string }).code)
          : '';
      if (code === 'auth/operation-not-allowed') {
        setAuthError(
          'O acesso por usuário e senha precisa ser ativado no Firebase Console (Authentication → Sign-in method → E-mail/senha).'
        );
      } else if (
        code === 'auth/invalid-credential' ||
        code === 'auth/wrong-password' ||
        code === 'auth/user-not-found' ||
        code === 'auth/invalid-email'
      ) {
        setAuthError(
          'Usuário ou senha incorretos. Confira os dados ou verifique se a conta foi cadastrada no Firebase Console.'
        );
      } else if (code === 'auth/too-many-requests') {
        setAuthError('Muitas tentativas seguidas. Aguarde alguns minutos e tente novamente.');
      } else {
        setAuthError('Não foi possível entrar agora. Tente novamente.');
      }
    } finally {
      setSigningIn(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setAuthError(null);
    setSigningInGoogle(true);
    handlingGoogleSignInRef.current = true;
    try {
      const credential = await signInWithPopup(auth, googleProvider);
      if (!isBootstrappedSupervisor(credential.user)) {
        const additionalInfo = getAdditionalUserInfo(credential);
        if (additionalInfo?.isNewUser) {
          try {
            await deleteUser(credential.user);
          } catch {
            await signOut(auth);
          }
        } else {
          await signOut(auth);
        }
        setUser(null);
        setIsSupervisor(false);
        setAuthError(
          'Acesso negado. Apenas a conta Google do administrador já cadastrado pode entrar.'
        );
      } else {
        setUser(credential.user);
        setIsSupervisor(true);
        setAuthReady(true);
        setCheckingRole(false);
      }
    } catch (err: unknown) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: string }).code)
          : '';
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        setAuthError('O login foi cancelado antes de concluir.');
      } else if (code === 'auth/popup-blocked') {
        setAuthError('O navegador bloqueou a janela de login. Permita pop-ups e tente novamente.');
      } else {
        setAuthError('Não foi possível entrar com o Google. Tente novamente.');
      }
    } finally {
      handlingGoogleSignInRef.current = false;
      setSigningInGoogle(false);
    }
  };

  const handleSignOut = async () => {
    setFeedback(null);
    setAuthError(null);
    await signOut(auth);
  };

  const handleRemoveSupervisor = async (admin: SupervisorAdminRecord) => {
    setRemovingAdminUid(admin.id);
    setFeedback(null);
    try {
      await removeSupervisorAdmin(admin.id);
      setFeedback({
        type: 'success',
        message: `Acesso de ${admin.displayName} revogado.`,
      });
    } catch {
      setFeedback({
        type: 'error',
        message: 'Não foi possível revogar o acesso deste encarregado.',
      });
    } finally {
      setRemovingAdminUid(null);
    }
  };

  const buildInitialBlockGroupInputs = (blocks: ParsedMonthBlock[]): Record<string, string> => {
    const map: Record<string, string> = {};
    for (const block of blocks) {
      const distinctDepts = Array.from(
        new Set(block.rows.map((r) => r.department.trim()).filter(Boolean))
      );
      map[block.id] = distinctDepts.length === 1 ? distinctDepts[0] : '';
    }
    return map;
  };

  const handleFileSelected = async (file: File | null) => {
    if (!file) return;
    setFeedback(null);
    setParseError(null);
    setParseWarnings([]);
    setParsedSheets(null);
    setSelectedSheetIndexes([]);
    setIsSelectingSheets(false);
    setParsedMonths(null);
    setBlockGroupInputs({});
    setSelectedImportIndexes([]);
    setActivePreviewIdx(0);
    setImportFileName(file.name);

    const result = await parseScheduleSpreadsheet(file, year, month);
    if (result.error) {
      setParseError(result.error);
      setParseWarnings(result.warnings);
      return;
    }

    const validSheets = result.sheets.filter((s) => s.hasSchedule);
    const nonInstructionSheets = result.sheets.filter((s) => !s.isInstructionSheet);
    setParsedSheets(result.sheets);
    setSelectedSheetIndexes(validSheets.map((s) => s.sheetIndex));

    if (validSheets.length > 1 || nonInstructionSheets.length > 1) {
      setIsSelectingSheets(true);
      setParsedMonths(null);
      setBlockGroupInputs({});
      setSelectedImportIndexes([]);
      setParseWarnings([]);
      return;
    }

    setParsedMonths(result.months);
    setBlockGroupInputs(buildInitialBlockGroupInputs(result.months));
    setSelectedImportIndexes(result.months.map((_, idx) => idx));
    setActivePreviewIdx(0);
    setParseWarnings(result.warnings);
  };

  const handleToggleSheet = (sheetIndex: number) => {
    setSelectedSheetIndexes((prev) =>
      prev.includes(sheetIndex)
        ? prev.filter((item) => item !== sheetIndex)
        : [...prev, sheetIndex]
    );
  };

  const handleSelectAllValidSheets = () => {
    if (!parsedSheets) return;
    setSelectedSheetIndexes(
      parsedSheets.filter((s) => s.hasSchedule).map((s) => s.sheetIndex)
    );
  };

  const handleClearSelectedSheets = () => {
    setSelectedSheetIndexes([]);
  };

  const handleConfirmSelectedSheets = () => {
    if (!parsedSheets) return;
    const chosenSheets = parsedSheets.filter(
      (s) => s.hasSchedule && selectedSheetIndexes.includes(s.sheetIndex)
    );
    if (chosenSheets.length === 0) return;

    const chosenMonths = chosenSheets.flatMap((s) => s.months);
    const chosenWarnings = chosenSheets.flatMap((s) => s.warnings);

    setParsedMonths(chosenMonths);
    setBlockGroupInputs(buildInitialBlockGroupInputs(chosenMonths));
    setSelectedImportIndexes(chosenMonths.map((_, idx) => idx));
    setActivePreviewIdx(0);
    setParseWarnings(chosenWarnings);
    setIsSelectingSheets(false);
  };

  const handleBackToSheetSelection = () => {
    setIsSelectingSheets(true);
  };

  const handleChangeBlockGroup = (blockIdx: number, rawGroup: string) => {
    const targetBlock = parsedMonths?.[blockIdx];
    if (!targetBlock) return;
    const limited = rawGroup.slice(0, 60);
    setBlockGroupInputs((prev) => ({ ...prev, [targetBlock.id]: limited }));
    const cleaned = sanitizeField(limited, 60);
    setParsedMonths((prev) => {
      if (!prev) return prev;
      return prev.map((block, i) =>
        i === blockIdx
          ? {
              ...block,
              rows: block.rows.map((row) => ({
                ...row,
                department: cleaned,
              })),
            }
          : block
      );
    });
  };

  const handleApplyGroupToAllBlocks = (rawGroup: string) => {
    if (!parsedMonths) return;
    const limited = rawGroup.slice(0, 60);
    const cleaned = sanitizeField(limited, 60);
    const nextInputs: Record<string, string> = {};
    for (const block of parsedMonths) {
      nextInputs[block.id] = limited;
    }
    setBlockGroupInputs(nextInputs);
    setParsedMonths((prev) => {
      if (!prev) return prev;
      return prev.map((block) => ({
        ...block,
        rows: block.rows.map((row) => ({
          ...row,
          department: cleaned,
        })),
      }));
    });
  };

  const handleToggleImportMonth = (idx: number) => {
    setSelectedImportIndexes((prev) =>
      prev.includes(idx) ? prev.filter((item) => item !== idx) : [...prev, idx]
    );
  };

  const handleChangeImportMonthYear = (idx: number, newYear: number) => {
    setParsedMonths((prev) => {
      if (!prev) return prev;
      return prev.map((block, i) =>
        i === idx ? rebuildMonthBlockForYear(block, newYear) : block
      );
    });
  };

  const handleCancelImport = () => {
    setParsedSheets(null);
    setSelectedSheetIndexes([]);
    setIsSelectingSheets(false);
    setParsedMonths(null);
    setBlockGroupInputs({});
    setSelectedImportIndexes([]);
    setActivePreviewIdx(0);
    setParseWarnings([]);
    setParseError(null);
    setImportFileName('');
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handlePublishImport = async () => {
    if (!user || !parsedMonths || selectedImportIndexes.length === 0) return;

    const blocksToPublish = parsedMonths.filter((_, idx) =>
      selectedImportIndexes.includes(idx)
    );
    if (blocksToPublish.length === 0) return;

    setPublishingImport(true);
    setFeedback(null);
    try {
      const { monthCount, totalRecords } = await publishMultiMonthSchedules(
        blocksToPublish,
        user.uid
      );
      const publishedLabels = Array.from(
        new Set(blocksToPublish.map((b) => `${b.monthLabel}/${b.year}`))
      );
      const distinctSheets = new Set(blocksToPublish.map((b) => b.sheetName)).size;
      const sheetSummary =
        distinctSheets > 1 ? `${distinctSheets} abas · ` : '';

      setFeedback({
        type: 'success',
        message: `Escala publicada para ${publishedLabels.join(', ')} (${sheetSummary}${monthCount} ${
          monthCount === 1 ? 'mês' : 'meses'
        } · ${totalRecords} ${totalRecords === 1 ? 'registro' : 'registros'}).`,
      });

      // If the currently displayed month wasn't part of the upload, jump straight to the first published month
      const includesCurrentMonth = blocksToPublish.some((b) => b.monthKey === monthKey);
      if (!includesCurrentMonth && onSelectMonth) {
        onSelectMonth(blocksToPublish[0].year, blocksToPublish[0].monthIndex);
      }

      handleCancelImport();
    } catch {
      setFeedback({
        type: 'error',
        message: 'Não foi possível salvar a planilha. Verifique sua conexão e permissões.',
      });
    } finally {
      setPublishingImport(false);
    }
  };

  const handleAddEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setFeedback(null);

    const cleanName = sanitizeField(newName, 80);
    const normalized = normalizeEmployeeName(cleanName);
    if (normalized.length < 2) {
      setFeedback({
        type: 'error',
        message: 'Informe o nome do funcionário com pelo menos 2 letras.',
      });
      return;
    }

    const docId = buildScheduleDocId(monthKey, cleanName);
    const isExisting = existingIdsSet.has(docId);

    const days: Record<string, ScheduleDayCode> = Object.fromEntries(
      Array.from({ length: totalDays }, (_, i) => [String(i + 1), 'T' as ScheduleDayCode])
    );

    setAddingEmployee(true);
    try {
      await saveEmployeeSchedule(
        {
          id: docId,
          monthKey,
          employeeName: cleanName,
          department: sanitizeField(newDepartment, 60),
          shift: sanitizeField(newShift, 40),
          days,
        },
        user.uid,
        isExisting
      );
      setNewName('');
      setNewDepartment('');
      setNewShift('');
      setFeedback({
        type: 'success',
        message: isExisting
          ? `Escala de ${cleanName} atualizada em ${monthTitle}.`
          : `${cleanName} adicionado(a) à escala de ${monthTitle}.`,
      });
    } catch {
      setFeedback({
        type: 'error',
        message: 'Erro ao salvar funcionário. Tente novamente.',
      });
    } finally {
      setAddingEmployee(false);
    }
  };

  const handleCycleDay = (schedule: EmployeeScheduleRecord, dayKey: string) => {
    const currentDays = draftDaysMap[schedule.id] ?? schedule.days;
    const currentCode = currentDays[dayKey] || 'T';
    const nextIdx = (SCHEDULE_CODE_CYCLE.indexOf(currentCode) + 1) % SCHEDULE_CODE_CYCLE.length;
    const nextCode = SCHEDULE_CODE_CYCLE[nextIdx];

    setDraftDaysMap((prev) => ({
      ...prev,
      [schedule.id]: {
        ...currentDays,
        [dayKey]: nextCode,
      },
    }));
  };

  const handleOpenEditEmployee = (schedule: EmployeeScheduleRecord) => {
    const currentDays = draftDaysMap[schedule.id] ?? schedule.days;
    setEditingEmployee({
      id: schedule.id,
      monthKey: schedule.monthKey,
      employeeName: schedule.employeeName,
      department: schedule.department,
      shift: schedule.shift,
      days: { ...currentDays },
    });
    setShowCopyFromPicker(false);
    setCopyFromSearch('');
    setCopiedFromNotice(null);
  };

  const handleCloseEditEmployee = () => {
    setEditingEmployee(null);
    setShowCopyFromPicker(false);
    setCopyFromSearch('');
    setCopiedFromNotice(null);
  };

  const handleCopyScheduleFromEmployee = (source: EmployeeScheduleRecord) => {
    const sourceDays = draftDaysMap[source.id] ?? source.days;
    const copiedDays: Record<string, ScheduleDayCode> = {};
    for (let d = 1; d <= totalDays; d++) {
      copiedDays[String(d)] = sourceDays[String(d)] || 'T';
    }
    setEditingEmployee((prev) => (prev ? { ...prev, days: copiedDays } : prev));
    setShowCopyFromPicker(false);
    setCopyFromSearch('');
    setCopiedFromNotice(source.employeeName);
  };

  const handleToggleEditModalDay = (dayKey: string) => {
    setEditingEmployee((prev) => {
      if (!prev) return prev;
      const currentCode = prev.days[dayKey] || 'T';
      const nextIdx =
        (SCHEDULE_CODE_CYCLE.indexOf(currentCode) + 1) % SCHEDULE_CODE_CYCLE.length;
      return {
        ...prev,
        days: {
          ...prev.days,
          [dayKey]: SCHEDULE_CODE_CYCLE[nextIdx],
        },
      };
    });
  };

  const handleSaveEditEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !editingEmployee) return;
    setFeedback(null);

    const cleanName = sanitizeField(editingEmployee.employeeName, 80);
    const normalized = normalizeEmployeeName(cleanName);
    if (normalized.length < 2) {
      setFeedback({
        type: 'error',
        message: 'Informe o nome do funcionário com pelo menos 2 letras.',
      });
      return;
    }

    setSavingEdit(true);
    try {
      await saveEmployeeSchedule(
        {
          id: editingEmployee.id,
          monthKey: editingEmployee.monthKey,
          employeeName: cleanName,
          department: sanitizeField(editingEmployee.department, 60),
          shift: sanitizeField(editingEmployee.shift, 40),
          days: editingEmployee.days,
        },
        user.uid,
        true
      );
      setDraftDaysMap((prev) => {
        const next = { ...prev };
        delete next[editingEmployee.id];
        return next;
      });
      setEditingEmployee(null);
      setFeedback({
        type: 'success',
        message: `Dados e escala de ${cleanName} atualizados.`,
      });
    } catch {
      setFeedback({
        type: 'error',
        message: 'Não foi possível salvar as alterações deste funcionário.',
      });
    } finally {
      setSavingEdit(false);
    }
  };

  const handleSaveRow = async (schedule: EmployeeScheduleRecord) => {
    if (!user) return;
    const editedDays = draftDaysMap[schedule.id];
    if (!editedDays) return;

    setSavingIds((prev) => ({ ...prev, [schedule.id]: true }));
    setFeedback(null);
    try {
      await saveEmployeeSchedule(
        {
          id: schedule.id,
          monthKey: schedule.monthKey,
          employeeName: schedule.employeeName,
          department: schedule.department,
          shift: schedule.shift,
          days: editedDays,
        },
        user.uid,
        true
      );
      setDraftDaysMap((prev) => {
        const next = { ...prev };
        delete next[schedule.id];
        return next;
      });
      setFeedback({
        type: 'success',
        message: `Alterações de ${schedule.employeeName} salvas.`,
      });
    } catch {
      setFeedback({
        type: 'error',
        message: `Não foi possível salvar a escala de ${schedule.employeeName}.`,
      });
    } finally {
      setSavingIds((prev) => ({ ...prev, [schedule.id]: false }));
    }
  };

  const handleSaveAllDirty = async () => {
    if (!user || dirtyIds.length === 0) return;
    setFeedback(null);
    const targets = schedules.filter((item) => draftDaysMap[item.id]);
    if (targets.length === 0) return;

    const savingFlags: Record<string, boolean> = {};
    targets.forEach((t) => {
      savingFlags[t.id] = true;
    });
    setSavingIds((prev) => ({ ...prev, ...savingFlags }));

    try {
      await Promise.all(
        targets.map((schedule) =>
          saveEmployeeSchedule(
            {
              id: schedule.id,
              monthKey: schedule.monthKey,
              employeeName: schedule.employeeName,
              department: schedule.department,
              shift: schedule.shift,
              days: draftDaysMap[schedule.id],
            },
            user.uid,
            true
          )
        )
      );
      setDraftDaysMap({});
      setFeedback({
        type: 'success',
        message: `${targets.length} escala(s) atualizada(s) com sucesso.`,
      });
    } catch {
      setFeedback({
        type: 'error',
        message: 'Erro ao salvar alterações pendentes. Tente novamente.',
      });
    } finally {
      setSavingIds({});
    }
  };

  const handleDeleteRow = async (schedule: EmployeeScheduleRecord) => {
    setDeletingId(schedule.id);
    setFeedback(null);
    try {
      await deleteEmployeeSchedule(schedule.id);
      setConfirmDeleteId(null);
      setDraftDaysMap((prev) => {
        const next = { ...prev };
        delete next[schedule.id];
        return next;
      });
      setFeedback({
        type: 'success',
        message: `${schedule.employeeName} removido(a) da escala de ${monthTitle}.`,
      });
    } catch {
      setFeedback({
        type: 'error',
        message: 'Não foi possível remover este funcionário.',
      });
    } finally {
      setDeletingId(null);
    }
  };

  const handleClearFilteredSchedules = async () => {
    if (!user || filteredSchedules.length === 0 || clearingFiltered) return;

    setClearingFiltered(true);
    setFeedback(null);
    try {
      const targetIds = new Set(filteredSchedules.map((s) => s.id));
      const hadDraftChanges = filteredSchedules.some((s) => Boolean(draftDaysMap[s.id]));

      const { updatedCount } = await batchClearSchedulesDays({
        schedules: filteredSchedules,
        totalDaysInMonth: totalDays,
        uid: user.uid,
      });

      if (hadDraftChanges) {
        setDraftDaysMap((prev) => {
          const next = { ...prev };
          for (const id of targetIds) {
            delete next[id];
          }
          return next;
        });
      }

      setConfirmClearFiltered(false);

      const scopeSuffix = activeTeamFilterLabel ? ` (${activeTeamFilterLabel})` : '';
      if (updatedCount > 0 || hadDraftChanges) {
        const affectedCount = Math.max(updatedCount, hadDraftChanges ? filteredSchedules.length : 0);
        setFeedback({
          type: 'success',
          message: `Folgas e dias limpos para ${affectedCount} ${
            affectedCount === 1 ? 'colaborador' : 'colaboradores'
          }${scopeSuffix} em ${monthTitle}.`,
        });
      } else {
        setFeedback({
          type: 'success',
          message: `A escala exibida${scopeSuffix} já estava limpa em ${monthTitle}.`,
        });
      }
    } catch {
      setFeedback({
        type: 'error',
        message: 'Não foi possível limpar os dias da escala. Verifique sua conexão e tente novamente.',
      });
    } finally {
      setClearingFiltered(false);
    }
  };

  // Loading auth state
  if (!authReady || checkingRole) {
    return (
      <section className="rounded-xl border border-slate-200 bg-white p-8 text-center">
        <p className="text-sm text-slate-500">Verificando acesso do encarregado...</p>
      </section>
    );
  }

  // Not signed in: Username + Password form (primary) & Google Sign-In (secondary)
  if (!user) {
    return (
      <section className="rounded-xl border border-slate-200 bg-white p-6 sm:p-8 max-w-md mx-auto space-y-5">
        <div className="flex items-start gap-3.5">
          <div className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#143B63]/10 text-[#143B63]">
            <Lock className="h-5 w-5" />
          </div>
          <div>
            <h2 className="font-display text-lg font-bold text-slate-900">
              Acesso do Encarregado
            </h2>
            <p className="mt-0.5 text-xs text-slate-600">
              Informe seu usuário e senha de encarregado para gerenciar as escalas.
            </p>
          </div>
        </div>

        {authError && (
          <div className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{authError}</span>
          </div>
        )}

        <form onSubmit={handlePasswordSignIn} className="space-y-3.5">
          <div>
            <label
              htmlFor="admin-username"
              className="block text-xs font-semibold text-slate-700 mb-1"
            >
              Usuário
            </label>
            <input
              id="admin-username"
              type="text"
              autoComplete="username"
              required
              value={usernameInput}
              onChange={(e) => setUsernameInput(e.target.value)}
              placeholder="Ex.: joao.maria"
              className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#143B63] focus:outline-none focus:ring-2 focus:ring-[#143B63]/15"
            />
          </div>

          <div>
            <label
              htmlFor="admin-password"
              className="block text-xs font-semibold text-slate-700 mb-1"
            >
              Senha
            </label>
            <div className="relative">
              <input
                id="admin-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                required
                value={passwordInput}
                onChange={(e) => setPasswordInput(e.target.value)}
                placeholder="Digite sua senha"
                className="w-full rounded-lg border border-slate-300 bg-white pl-3.5 pr-10 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#143B63] focus:outline-none focus:ring-2 focus:ring-[#143B63]/15"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700"
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={signingIn || signingInGoogle}
            className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#143B63] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#0F2F50] disabled:opacity-60 transition-colors"
          >
            <Lock className="h-4 w-4" />
            {signingIn ? 'Entrando...' : 'Entrar'}
          </button>
        </form>

        <div className="relative flex items-center py-1">
          <div className="flex-grow border-t border-slate-200" />
          <span className="mx-3 shrink text-[11px] font-medium text-slate-400">ou</span>
          <div className="flex-grow border-t border-slate-200" />
        </div>

        <button
          type="button"
          onClick={handleGoogleSignIn}
          disabled={signingIn || signingInGoogle}
          className="w-full inline-flex items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60 transition-colors"
        >
          <ShieldCheck className="h-4 w-4 text-[#143B63]" />
          {signingInGoogle ? 'Abrindo login Google...' : 'Entrar com Google (Administrador)'}
        </button>
      </section>
    );
  }

  // Fallback guard if a non-authorized session is transiently present while signing out
  if (!isSupervisor) {
    return (
      <section className="rounded-xl border border-slate-200 bg-white p-6 sm:p-8 max-w-md mx-auto space-y-4">
        <div className="flex items-start gap-3">
          <AlertCircle className="h-5 w-5 text-rose-600 shrink-0 mt-0.5" />
          <div>
            <h2 className="font-display text-base font-bold text-slate-900">
              Acesso não autorizado
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              Apenas o administrador já cadastrado pode acessar este painel. O cadastro de novos administradores está desativado no momento.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={handleSignOut}
          className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors"
        >
          <LogOut className="h-3.5 w-3.5" />
          Voltar para o login
        </button>
      </section>
    );
  }

  const sessionIdentifier = formatSupervisorIdentifier(user.email);

  const handleExportPdf = async () => {
    const targetList = filteredSchedules;
    if (targetList.length === 0 || exportingPdf) return;
    setExportingPdf(true);
    setFeedback(null);
    try {
      await exportScheduleToPdf({
        year,
        monthZeroBased: month,
        schedules: targetList,
        draftDaysMap,
        supervisorName: user.displayName || sessionIdentifier || undefined,
        teamFilterLabel: activeTeamFilterLabel,
      });
    } catch (err) {
      console.error('Erro ao exportar PDF:', err);
      setFeedback({
        type: 'error',
        message: 'Não foi possível gerar o PDF da escala. Tente novamente.',
      });
    } finally {
      setExportingPdf(false);
    }
  };

  const handleExportIndividualTimecardsPdf = async () => {
    const targetList = filteredSchedules;
    if (targetList.length === 0 || exportingTimecardsPdf) return;
    setExportingTimecardsPdf(true);
    setFeedback(null);
    try {
      await exportIndividualTimecardsToPdf({
        year,
        monthZeroBased: month,
        schedules: targetList,
        draftDaysMap,
        teamFilterLabel: activeTeamFilterLabel,
      });
    } catch (err) {
      console.error('Erro ao exportar folhas de ponto:', err);
      setFeedback({
        type: 'error',
        message: 'Não foi possível gerar o PDF das folhas de ponto. Tente novamente.',
      });
    } finally {
      setExportingTimecardsPdf(false);
    }
  };

  // Authorized supervisor workspace
  return (
    <div className="space-y-6">
      <datalist id="admin-team-groups-list">
        {knownGroupNames.map((groupName) => (
          <option key={groupName} value={groupName} />
        ))}
      </datalist>

      {/* Supervisor Session Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between rounded-xl border border-slate-200 bg-white px-5 py-3.5">
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            {isMainAdmin ? 'Sessão Super Admin' : 'Sessão de Encarregado'}
          </p>
          <p className="mt-0.5 text-sm font-medium text-slate-900 truncate">
            {user.displayName || sessionIdentifier || 'Encarregado'}
            {user.displayName && sessionIdentifier ? (
              <span className="font-normal text-slate-500"> · {sessionIdentifier}</span>
            ) : null}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {filteredSchedules.length > 0 && (
            <>
              <button
                type="button"
                disabled={exportingTimecardsPdf}
                onClick={() => void handleExportIndividualTimecardsPdf()}
                title="Gerar um único PDF com o calendário individual da escala de cada colaborador (1 página por pessoa)"
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 transition-colors"
              >
                <CalendarDays className="h-3.5 w-3.5 text-[#143B63]" />
                {exportingTimecardsPdf ? 'Gerando Calendários...' : 'Calendários Individuais (PDF)'}
              </button>
              <button
                type="button"
                disabled={exportingPdf}
                onClick={() => void handleExportPdf()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 transition-colors"
              >
                <FileText className="h-3.5 w-3.5 text-[#143B63]" />
                {exportingPdf ? 'Gerando PDF...' : 'Exportar PDF'}
              </button>
              <button
                type="button"
                onClick={() => void downloadStandardExcelTemplate(year, month, filteredSchedules)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors"
              >
                <Download className="h-3.5 w-3.5 text-[#143B63]" />
                Exportar Excel (.xlsx)
              </button>
            </>
          )}
          <button
            type="button"
            onClick={handleSignOut}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900 transition-colors"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sair
          </button>
        </div>
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <div
          className={`flex items-start justify-between gap-3 rounded-xl border px-4 py-3 text-sm ${
            feedback.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-rose-200 bg-rose-50 text-rose-900'
          }`}
        >
          <div className="flex items-start gap-2.5">
            {feedback.type === 'success' ? (
              <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5 text-emerald-700" />
            ) : (
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-rose-700" />
            )}
            <span>{feedback.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            aria-label="Fechar aviso"
            className="text-current opacity-60 hover:opacity-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Section 0: Admin Consolidated Dashboard */}
      <AdminScheduleDashboard
        year={year}
        month={month}
        monthTitle={monthTitle}
        schedules={filteredSchedules}
        draftDaysMap={draftDaysMap}
        loadingSchedules={loadingSchedules}
        teamFilterLabel={activeTeamFilterLabel}
        onSelectEmployeePreview={onSelectEmployeePreview}
      />

      {/* Section 1: Standard Spreadsheet & Automatic Import */}
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="border-b border-slate-200 px-5 py-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="font-display text-base font-bold text-slate-900 flex items-center gap-2">
              <FileSpreadsheet className="h-4 w-4 text-[#143B63]" />
              Planilha Padrão e Importação Automática
            </h2>
            <p className="mt-0.5 text-xs text-slate-600">
              Baixe o modelo pronto de {monthTitle}, preencha no Excel ou Google Planilhas e anexe abaixo para preencher tudo automaticamente.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void downloadStandardExcelTemplate(year, month)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#143B63] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#0F2F50] transition-colors"
            >
              <Download className="h-3.5 w-3.5" />
              Baixar Planilha Padrão (.xlsx)
            </button>
            <button
              type="button"
              onClick={() => downloadStandardCsvTemplate(year, month)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors"
            >
              <Download className="h-3.5 w-3.5" />
              Modelo (.csv)
            </button>
          </div>
        </div>

        <div className="p-5 space-y-4">
          {/* Code Reference Strip */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-slate-600">
            <span className="font-semibold text-slate-800">Códigos aceitos na planilha:</span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-xs bg-slate-300" />
              <strong className="font-mono text-slate-900">vazio / T</strong>
              <span>Trabalho</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-xs bg-emerald-600" />
              <strong className="font-mono text-slate-900">DS / F</strong>
              <span>Folga</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-xs bg-violet-600" />
              <strong className="font-mono text-slate-900">BH</strong>
              <span>Banco de Horas</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-xs bg-amber-500" />
              <strong className="font-mono text-slate-900">FR</strong>
              <span>Feriado</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-xs bg-sky-600" />
              <strong className="font-mono text-slate-900">FE</strong>
              <span>Férias</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-xs bg-rose-600" />
              <strong className="font-mono text-slate-900">A</strong>
              <span>Afastamento</span>
            </span>
          </div>

          {/* File Upload Dropzone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              const file = e.dataTransfer.files?.[0] || null;
              void handleFileSelected(file);
            }}
            className={`rounded-lg border border-dashed px-5 py-6 text-center transition-colors ${
              isDragging
                ? 'border-[#143B63] bg-slate-50'
                : 'border-slate-300 bg-slate-50/50 hover:bg-slate-50'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.xls,.csv"
              className="sr-only"
              id="schedule-spreadsheet-upload"
              onChange={(e) => {
                const file = e.target.files?.[0] || null;
                void handleFileSelected(file);
              }}
            />
            <Upload className="mx-auto h-6 w-6 text-[#143B63]" />
            <p className="mt-2 text-sm font-medium text-slate-900">
              Arraste a planilha preenchida aqui ou selecione do computador
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Compatível com a planilha da empresa (ESCALA MENSAL com DS/FR, vários meses lado a lado ou em múltiplas abas) em .xlsx, .xls ou .csv
            </p>
            <label
              htmlFor="schedule-spreadsheet-upload"
              className="mt-3 inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 transition-colors"
            >
              <Upload className="h-3.5 w-3.5" />
              Anexar Planilha
            </label>
          </div>

          {/* Parse Error */}
          {parseError && (
            <div className="flex items-start gap-2.5 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold">Não foi possível ler "{importFileName}"</p>
                <p className="mt-0.5">{parseError}</p>
              </div>
            </div>
          )}

          {/* Multi-Sheet Selection Prompt */}
          {isSelectingSheets && parsedSheets && parsedSheets.length > 0 && (() => {
            const validSheets = parsedSheets.filter((s) => s.hasSchedule);
            const selectedValidSheets = validSheets.filter((s) =>
              selectedSheetIndexes.includes(s.sheetIndex)
            );
            const selectedCount = selectedValidSheets.length;

            return (
              <div className="rounded-lg border border-slate-200 overflow-hidden">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-slate-200 bg-slate-50 px-4 py-3">
                  <div>
                    <p className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                      <Layers className="h-4 w-4 text-[#143B63] shrink-0" />
                      Abas detectadas em "{importFileName}"
                    </p>
                    <p className="mt-0.5 text-xs text-slate-600">
                      Encontramos {validSheets.length}{' '}
                      {validSheets.length === 1 ? 'aba com escala' : 'abas com escalas'} (de{' '}
                      {parsedSheets.length} abas no arquivo). Escolha quais deseja adicionar:
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={handleCancelImport}
                      className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 transition-colors"
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      disabled={selectedCount === 0}
                      onClick={handleConfirmSelectedSheets}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#143B63] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#0F2F50] disabled:opacity-50 transition-colors"
                    >
                      <Check className="h-3.5 w-3.5" />
                      Continuar ({selectedCount}{' '}
                      {selectedCount === 1 ? 'aba' : 'abas'})
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 py-2 text-xs">
                  <span className="text-slate-600">
                    {selectedCount} de {validSheets.length}{' '}
                    {validSheets.length === 1 ? 'aba válida selecionada' : 'abas válidas selecionadas'}
                  </span>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={handleSelectAllValidSheets}
                      className="font-semibold text-[#143B63] hover:underline"
                    >
                      Selecionar todas
                    </button>
                    <button
                      type="button"
                      onClick={handleClearSelectedSheets}
                      className="font-medium text-slate-500 hover:text-slate-800 hover:underline"
                    >
                      Desmarcar todas
                    </button>
                  </div>
                </div>

                <div className="divide-y divide-slate-200 bg-white max-h-72 overflow-y-auto">
                  {parsedSheets.map((sheet) => {
                    const isChecked = selectedSheetIndexes.includes(sheet.sheetIndex);
                    const monthLabels = sheet.months
                      .map((m) => `${m.monthLabel}/${m.year}`)
                      .join(', ');

                    return (
                      <label
                        key={`${sheet.sheetIndex}-${sheet.sheetName}`}
                        className={`flex items-start gap-3 px-4 py-3 text-xs transition-colors ${
                          sheet.hasSchedule
                            ? 'cursor-pointer hover:bg-slate-50'
                            : 'cursor-not-allowed bg-slate-50/60 text-slate-400'
                        }`}
                      >
                        <input
                          type="checkbox"
                          disabled={!sheet.hasSchedule}
                          checked={sheet.hasSchedule && isChecked}
                          onChange={() => handleToggleSheet(sheet.sheetIndex)}
                          className="mt-0.5 rounded border-slate-300 text-[#143B63] focus:ring-[#143B63] disabled:opacity-40"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span
                              className={`text-sm font-semibold ${
                                sheet.hasSchedule ? 'text-slate-900' : 'text-slate-400'
                              }`}
                            >
                              {sheet.sheetName}
                            </span>
                            {sheet.hasSchedule ? (
                              <span className="font-mono text-[11px] font-semibold text-emerald-700">
                                {sheet.uniqueEmployees}{' '}
                                {sheet.uniqueEmployees === 1 ? 'colaborador' : 'colaboradores'}
                              </span>
                            ) : (
                              <span className="text-[11px] text-slate-400">
                                {sheet.isInstructionSheet
                                  ? 'Aba de instruções'
                                  : 'Sem escala detectada'}
                              </span>
                            )}
                          </div>
                          {sheet.hasSchedule && (
                            <p className="mt-0.5 text-slate-600">
                              {sheet.months.length === 1 ? 'Mês: ' : 'Meses: '}
                              <span className="font-medium text-slate-800">{monthLabels}</span>
                            </p>
                          )}
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>
            );
          })()}

          {/* Multi-Month / Multi-Sheet Parsed Preview */}
          {!isSelectingSheets && parsedMonths && parsedMonths.length > 0 && (() => {
            const activeBlock = parsedMonths[activePreviewIdx] || parsedMonths[0];
            const selectedBlocks = parsedMonths.filter((_, idx) =>
              selectedImportIndexes.includes(idx)
            );
            const distinctMonthCount = new Set(
              selectedBlocks.map((b) => b.monthKey)
            ).size;
            const totalUniqueRecords = new Set(
              selectedBlocks.flatMap((b) => b.rows.map((r) => r.docId))
            ).size;
            const distinctSheetCount = new Set(
              parsedMonths.map((b) => b.sheetName)
            ).size;
            const hasMultipleWorkbookSheets = Boolean(
              parsedSheets &&
                (parsedSheets.filter((s) => s.hasSchedule).length > 1 ||
                  parsedSheets.filter((s) => !s.isInstructionSheet).length > 1)
            );
            const yearOptions = Array.from({ length: 7 }, (_, i) => year - 1 + i);

            return (
              <div className="rounded-lg border border-slate-200 overflow-hidden">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-slate-200 bg-slate-50 px-4 py-3">
                  <div>
                    <p className="text-sm font-semibold text-slate-900">
                      Pré-visualização:{' '}
                      {distinctSheetCount > 1
                        ? `${distinctSheetCount} abas · ${parsedMonths.length} ${
                            parsedMonths.length === 1 ? 'escala' : 'escalas'
                          }`
                        : `${parsedMonths.length} ${
                            parsedMonths.length === 1 ? 'mês detectado' : 'meses detectados'
                          }`}{' '}
                      em "{importFileName}"
                    </p>
                    <p className="text-xs text-slate-600">
                      Todos os meses e abas marcados serão registrados nos respectivos calendários.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {hasMultipleWorkbookSheets && (
                      <button
                        type="button"
                        onClick={handleBackToSheetSelection}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 transition-colors"
                      >
                        <Layers className="h-3.5 w-3.5 text-[#143B63]" />
                        Alterar abas
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={handleCancelImport}
                      className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 transition-colors"
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      disabled={publishingImport || selectedBlocks.length === 0}
                      onClick={handlePublishImport}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-60 transition-colors"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      {publishingImport
                        ? 'Publicando...'
                        : `Publicar ${distinctMonthCount} ${
                            distinctMonthCount === 1 ? 'mês' : 'meses'
                          } (${totalUniqueRecords})`}
                    </button>
                  </div>
                </div>

                {/* Detected Months / Sheets Selector Strip */}
                <div className="border-b border-slate-200 bg-white px-4 py-3 flex flex-wrap gap-2">
                  {parsedMonths.map((block, idx) => {
                    const isChecked = selectedImportIndexes.includes(idx);
                    const isActiveTab = idx === activePreviewIdx;
                    const blockYears = yearOptions.includes(block.year)
                      ? yearOptions
                      : [...yearOptions, block.year].sort((a, b) => a - b);

                    return (
                      <div
                        key={block.id}
                        className={`inline-flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs transition-colors ${
                          isActiveTab
                            ? 'border-[#143B63] bg-slate-50'
                            : 'border-slate-200 bg-white hover:bg-slate-50/70'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => handleToggleImportMonth(idx)}
                          aria-label={`Incluir ${block.monthLabel} de ${block.year} (${block.sheetName})`}
                          className="rounded border-slate-300 text-[#143B63] focus:ring-[#143B63]"
                        />
                        <button
                          type="button"
                          onClick={() => setActivePreviewIdx(idx)}
                          className={`font-semibold text-left ${
                            isChecked ? 'text-slate-900' : 'text-slate-400 line-through'
                          }`}
                        >
                          {block.monthLabel}
                          {distinctSheetCount > 1 && (
                            <span className="ml-1 font-normal text-slate-500">
                              ({block.sheetName})
                            </span>
                          )}
                        </button>
                        <select
                          aria-label={`Ano de ${block.monthLabel} (${block.sheetName})`}
                          value={block.year}
                          onChange={(e) =>
                            handleChangeImportMonthYear(idx, Number(e.target.value))
                          }
                          className="rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[11px] font-semibold text-slate-700 focus:border-[#143B63] focus:outline-none"
                        >
                          {blockYears.map((yr) => (
                            <option key={yr} value={yr}>
                              {yr}
                            </option>
                          ))}
                        </select>
                        <span className="text-[11px] text-slate-500">
                          · {block.rows.length} colab.
                        </span>
                      </div>
                    );
                  })}
                </div>

                {/* Team / Group Assignment Bar for Active Scale */}
                <div className="border-b border-slate-200 bg-slate-50/60 px-4 py-2.5 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-2.5 flex-1 min-w-0">
                    <label
                      htmlFor="import-block-group"
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 whitespace-nowrap"
                    >
                      <Users className="h-3.5 w-3.5 text-[#143B63]" />
                      Grupo / Equipe desta escala:
                    </label>
                    <input
                      id="import-block-group"
                      type="text"
                      list="admin-team-groups-list"
                      maxLength={60}
                      value={blockGroupInputs[activeBlock.id] ?? ''}
                      onChange={(e) =>
                        handleChangeBlockGroup(activePreviewIdx, e.target.value)
                      }
                      placeholder="Ex.: Sala do transporte, Logística (opcional)"
                      className="w-full sm:max-w-xs rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#143B63] focus:outline-none focus:ring-2 focus:ring-[#143B63]/15"
                    />
                  </div>
                  {parsedMonths.length > 1 && (
                    <button
                      type="button"
                      onClick={() =>
                        handleApplyGroupToAllBlocks(blockGroupInputs[activeBlock.id] ?? '')
                      }
                      className="self-start sm:self-auto rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 transition-colors whitespace-nowrap"
                    >
                      Aplicar grupo a todas ({parsedMonths.length})
                    </button>
                  )}
                </div>

                {parseWarnings.length > 0 && (
                  <div className="border-b border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900 space-y-1">
                    {parseWarnings.map((warn, idx) => (
                      <p key={idx}>• {warn}</p>
                    ))}
                  </div>
                )}

                <div className="overflow-x-auto max-h-64 overflow-y-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-white border-b border-slate-200 text-slate-500">
                      <tr>
                        <th className="px-4 py-2 font-semibold">
                          Colaborador ({activeBlock.monthLabel}/{activeBlock.year}
                          {distinctSheetCount > 1 ? ` · ${activeBlock.sheetName}` : ''})
                        </th>
                        <th className="px-4 py-2 font-semibold">Equipe / Grupo · Turno</th>
                        <th className="px-4 py-2 font-semibold text-right">Folgas (DS)</th>
                        <th className="px-4 py-2 font-semibold text-right">Feriados/Outros</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 bg-white">
                      {activeBlock.rows.map((row) => (
                        <tr key={row.docId}>
                          <td className="px-4 py-2 font-medium text-slate-900">
                            {row.employeeName}
                          </td>
                          <td className="px-4 py-2 text-slate-600">
                            {[row.department, row.shift].filter(Boolean).join(' · ') || '—'}
                          </td>
                          <td className="px-4 py-2 text-right font-mono tabular-nums text-emerald-700 font-semibold">
                            {row.offCount}
                          </td>
                          <td className="px-4 py-2 text-right font-mono tabular-nums text-slate-600">
                            {row.specialCount}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })()}
        </div>
      </section>

      {/* Section 2: Manual Schedule Builder & Matrix Editor */}
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="border-b border-slate-200 px-5 py-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="font-display text-base font-bold text-slate-900">
              Equipe e Editor da Escala — {monthTitle}
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0 self-start sm:self-auto">
            {filteredSchedules.length > 0 && (
              <>
                <button
                  type="button"
                  disabled={exportingTimecardsPdf}
                  onClick={() => void handleExportIndividualTimecardsPdf()}
                  title="Gerar um único PDF com o calendário individual da escala de cada colaborador (1 página por pessoa)"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 transition-colors"
                >
                  <CalendarDays className="h-3.5 w-3.5 text-[#143B63]" />
                  {exportingTimecardsPdf ? 'Gerando Calendários...' : 'Calendários Individuais (PDF)'}
                </button>
                <button
                  type="button"
                  disabled={exportingPdf}
                  onClick={() => void handleExportPdf()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 transition-colors"
                >
                  <FileText className="h-3.5 w-3.5 text-[#143B63]" />
                  {exportingPdf ? 'Gerando PDF...' : 'Exportar PDF'}
                </button>
              </>
            )}
            {dirtyIds.length > 0 && (
              <button
                type="button"
                onClick={handleSaveAllDirty}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#143B63] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#0F2F50] transition-colors"
              >
                <Save className="h-3.5 w-3.5" />
                Salvar alterações ({dirtyIds.length})
              </button>
            )}
          </div>
        </div>

        {/* Add Employee Form */}
        <form
          onSubmit={handleAddEmployee}
          className="border-b border-slate-200 bg-slate-50/70 px-5 py-4"
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-12 items-end">
            <div className="sm:col-span-4">
              <label
                htmlFor="new-emp-name"
                className="block text-xs font-semibold text-slate-700 mb-1"
              >
                Nome do funcionário
              </label>
              <input
                id="new-emp-name"
                type="text"
                required
                maxLength={80}
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Ex.: Ana Paula Souza"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#143B63] focus:outline-none focus:ring-2 focus:ring-[#143B63]/15"
              />
            </div>

            <div className="sm:col-span-3">
              <label
                htmlFor="new-emp-dept"
                className="block text-xs font-semibold text-slate-700 mb-1"
              >
                Equipe / Grupo (opcional)
              </label>
              <input
                id="new-emp-dept"
                type="text"
                list="admin-team-groups-list"
                maxLength={60}
                value={newDepartment}
                onChange={(e) => setNewDepartment(e.target.value)}
                placeholder="Ex.: Sala do transporte"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#143B63] focus:outline-none focus:ring-2 focus:ring-[#143B63]/15"
              />
            </div>

            <div className="sm:col-span-3">
              <label
                htmlFor="new-emp-shift"
                className="block text-xs font-semibold text-slate-700 mb-1"
              >
                Turno (opcional)
              </label>
              <input
                id="new-emp-shift"
                type="text"
                maxLength={40}
                value={newShift}
                onChange={(e) => setNewShift(e.target.value)}
                placeholder="Ex.: 08:00 - 17:00"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#143B63] focus:outline-none focus:ring-2 focus:ring-[#143B63]/15"
              />
            </div>

            <div className="sm:col-span-2">
              <button
                type="submit"
                disabled={addingEmployee}
                className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#143B63] px-3.5 py-2 text-sm font-medium text-white hover:bg-[#0F2F50] disabled:opacity-60 transition-colors"
              >
                <Plus className="h-4 w-4" />
                {addingEmployee ? 'Salvando...' : 'Adicionar'}
              </button>
            </div>
          </div>
        </form>

        {/* Admin-only Team Filter & Schedule Actions Bar */}
        {!loadingSchedules && schedules.length > 0 && (
          <div className="border-b border-slate-200 bg-white px-5 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              {teamOptions.length > 0 && (
                <>
                  <label
                    htmlFor="admin-team-filter"
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700"
                  >
                    <Filter className="h-3.5 w-3.5 text-[#143B63]" />
                    Filtrar por equipe:
                  </label>
                  <select
                    id="admin-team-filter"
                    value={teamFilter}
                    onChange={(e) => setTeamFilter(e.target.value)}
                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 focus:border-[#143B63] focus:outline-none focus:ring-2 focus:ring-[#143B63]/15"
                  >
                    <option value={TEAM_FILTER_ALL}>
                      Todas as equipes ({schedules.length})
                    </option>
                    {teamOptions.map((team) => (
                      <option key={team.name} value={team.name}>
                        {team.name} ({team.count})
                      </option>
                    ))}
                    {unassignedCount > 0 && (
                      <option value={TEAM_FILTER_NONE}>
                        Sem equipe ({unassignedCount})
                      </option>
                    )}
                  </select>
                  {teamFilter !== TEAM_FILTER_ALL && (
                    <button
                      type="button"
                      onClick={() => setTeamFilter(TEAM_FILTER_ALL)}
                      className="text-xs font-medium text-[#143B63] hover:underline"
                    >
                      Limpar filtro
                    </button>
                  )}
                </>
              )}
              {teamFilter !== TEAM_FILTER_ALL && (
                <span className="text-xs text-slate-500">
                  Exibindo {filteredSchedules.length} de {schedules.length} colaboradores
                </span>
              )}
            </div>

            {filteredSchedules.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                {!confirmClearFiltered && (
                  <button
                    type="button"
                    onClick={() => setShowTeamRulesModal(true)}
                    title="Editar regras desta equipe e gerar a escala automática do próximo mês"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:text-[#143B63] transition-colors"
                  >
                    <SlidersHorizontal className="h-3.5 w-3.5 text-[#143B63]" />
                    Regras e Próximo Mês
                  </button>
                )}
                {confirmClearFiltered ? (
                  <div className="flex flex-wrap items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs">
                    <span className="font-medium text-rose-900">
                      Limpar folgas e dias de {filteredSchedules.length}{' '}
                      {filteredSchedules.length === 1 ? 'colaborador' : 'colaboradores'}
                      {activeTeamFilterLabel ? ` (${activeTeamFilterLabel})` : ''}?
                    </span>
                    <button
                      type="button"
                      disabled={clearingFiltered}
                      onClick={() => void handleClearFilteredSchedules()}
                      className="rounded bg-rose-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-60 transition-colors"
                    >
                      {clearingFiltered ? 'Limpando...' : 'Confirmar'}
                    </button>
                    <button
                      type="button"
                      disabled={clearingFiltered}
                      onClick={() => setConfirmClearFiltered(false)}
                      className="rounded border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 transition-colors"
                    >
                      Cancelar
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmClearFiltered(true)}
                    title={
                      activeTeamFilterLabel
                        ? `Limpar folgas e dias marcados da equipe "${activeTeamFilterLabel}"`
                        : 'Limpar folgas e dias marcados de todos os colaboradores exibidos'
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700 transition-colors"
                  >
                    <Eraser className="h-3.5 w-3.5" />
                    Limpar
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {/* Interactive Matrix */}
        {loadingSchedules ? (
          <div className="px-5 py-10 text-center text-sm text-slate-500">
            Carregando equipe de {monthTitle}...
          </div>
        ) : schedules.length === 0 ? (
          <div className="px-5 py-10 text-center space-y-1">
            <p className="text-sm font-medium text-slate-800">
              Nenhum funcionário cadastrado em {monthTitle}.
            </p>
            <p className="text-xs text-slate-500">
              Anexe a planilha padrão acima ou adicione o primeiro funcionário no formulário.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/90 text-slate-600">
                  <th className="sticky left-0 z-10 min-w-52 bg-slate-50 px-4 py-2.5 text-left font-semibold border-r border-slate-200">
                    Funcionário (
                    {teamFilter !== TEAM_FILTER_ALL
                      ? `${filteredSchedules.length} de ${schedules.length}`
                      : schedules.length}
                    )
                  </th>
                  {monthDaysInfo.map((d) => (
                    <th
                      key={d.key}
                      className={`min-w-9 px-1 py-2 text-center font-medium ${
                        d.isSunday ? 'bg-slate-100/80 text-slate-900' : ''
                      }`}
                    >
                      <div className="text-[10px] text-slate-400 leading-none">
                        {d.weekdayLetter}
                      </div>
                      <div className="mt-0.5 font-mono text-[11px] font-semibold tabular-nums">
                        {d.label}
                      </div>
                    </th>
                  ))}
                  <th className="min-w-24 px-3 py-2.5 text-right font-semibold border-l border-slate-200">
                    Ações
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filteredSchedules.map((schedule) => {
                  const activeDays = draftDaysMap[schedule.id] ?? schedule.days;
                  const isDirty = Boolean(draftDaysMap[schedule.id]);
                  const isSaving = Boolean(savingIds[schedule.id]);
                  const isConfirmingDelete = confirmDeleteId === schedule.id;

                  return (
                    <tr
                      key={schedule.id}
                      className={isDirty ? 'bg-amber-50/30' : 'bg-white hover:bg-slate-50/40'}
                    >
                      <td className="sticky left-0 z-10 bg-white px-4 py-2.5 border-r border-slate-200 align-middle">
                        <div className="min-w-0">
                          <button
                            type="button"
                            onClick={() => onSelectEmployeePreview(schedule.normalizedName)}
                            className="text-left font-semibold text-slate-900 hover:text-[#143B63] hover:underline truncate block max-w-44"
                            title="Ver calendário individual deste funcionário"
                          >
                            {schedule.employeeName}
                          </button>
                          {(schedule.department || schedule.shift) && (
                            <p className="text-[11px] text-slate-500 truncate max-w-44">
                              {[schedule.department, schedule.shift].filter(Boolean).join(' · ')}
                            </p>
                          )}
                        </div>
                      </td>

                      {monthDaysInfo.map((d) => {
                        const code: ScheduleDayCode = activeDays[d.key] || 'T';
                        const meta = SCHEDULE_DAY_META[code];
                        return (
                          <td
                            key={d.key}
                            className={`px-0.5 py-1.5 text-center ${
                              d.isSunday ? 'bg-slate-50/70' : ''
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => handleCycleDay(schedule, d.key)}
                              title={`Dia ${d.label}: ${meta.label} (clique para alternar)`}
                              className={`h-7 w-7 rounded border font-mono text-[11px] font-semibold transition-colors ${meta.matrixBtnClass}`}
                            >
                              {code}
                            </button>
                          </td>
                        );
                      })}

                      <td className="px-3 py-2 text-right border-l border-slate-200 whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {isDirty && (
                            <button
                              type="button"
                              disabled={isSaving}
                              onClick={() => handleSaveRow(schedule)}
                              className="inline-flex items-center gap-1 rounded bg-[#143B63] px-2 py-1 text-[11px] font-semibold text-white hover:bg-[#0F2F50] disabled:opacity-60"
                            >
                              <Save className="h-3 w-3" />
                              {isSaving ? '...' : 'Salvar'}
                            </button>
                          )}

                          {!isConfirmingDelete && (
                            <button
                              type="button"
                              onClick={() => handleOpenEditEmployee(schedule)}
                              aria-label={`Editar ${schedule.employeeName}`}
                              title="Editar nome, setor, turno e dias"
                              className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 hover:text-[#143B63] transition-colors"
                            >
                              <Pencil className="h-3 w-3" />
                              Editar
                            </button>
                          )}

                          {isConfirmingDelete ? (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                disabled={deletingId === schedule.id}
                                onClick={() => handleDeleteRow(schedule)}
                                className="rounded bg-rose-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-rose-700"
                              >
                                {deletingId === schedule.id ? '...' : 'Confirmar'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="rounded border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-600 hover:bg-slate-50"
                              >
                                Não
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(schedule.id)}
                              aria-label={`Remover ${schedule.employeeName}`}
                              title="Remover funcionário deste mês"
                              className="inline-flex h-7 w-7 items-center justify-center rounded text-slate-400 hover:bg-rose-50 hover:text-rose-600 transition-colors"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Team Rules & Smart Next-Month Schedule Modal */}
      <TeamRulesAndGeneratorPanel
        isOpen={showTeamRulesModal}
        onClose={() => setShowTeamRulesModal(false)}
        year={year}
        month={month}
        monthTitle={monthTitle}
        schedules={schedules}
        draftDaysMap={draftDaysMap}
        loadingSchedules={loadingSchedules}
        teamOptions={teamOptions}
        unassignedCount={unassignedCount}
        activeTeamFilter={teamFilter}
        uid={user.uid}
        onSelectMonth={onSelectMonth}
        onFeedback={setFeedback}
      />

      {/* Section 3: Batch Holiday Adjustment (All Authorized Admins) */}
      <SuperAdminHolidayPanel
        year={year}
        month={month}
        monthKey={monthKey}
        monthTitle={monthTitle}
        schedules={schedules}
        loadingSchedules={loadingSchedules}
        uid={user.uid}
        onSyncDraftDays={(updatedDaysByScheduleId, changedDayKeys) => {
          setDraftDaysMap((prev) => {
            let mutated = false;
            const next = { ...prev };
            for (const [scheduleId, updatedDays] of Object.entries(updatedDaysByScheduleId)) {
              if (next[scheduleId]) {
                const merged = { ...next[scheduleId] };
                for (const dayKey of changedDayKeys) {
                  if (dayKey in updatedDays) {
                    merged[dayKey] = updatedDays[dayKey];
                  }
                }
                next[scheduleId] = merged;
                mutated = true;
              }
            }
            return mutated ? next : prev;
          });
        }}
        onFeedback={setFeedback}
      />

      {/* Section 4: Authorized Supervisors (New Admin Registration Locked) */}
      {isMainAdmin && (
        <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="border-b border-slate-200 px-5 py-4 flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="font-display text-base font-bold text-slate-900 flex items-center gap-2">
                <Lock className="h-4 w-4 text-[#143B63]" />
                Encarregados Autorizados
              </h2>
              <p className="mt-0.5 text-xs text-slate-600">
                O cadastro de novos administradores está bloqueado no momento. Apenas contas já cadastradas têm acesso.
              </p>
            </div>
          </div>

          {admins.length === 0 ? (
            <div className="px-5 py-5 text-xs text-slate-500">
              Nenhum encarregado adicional autorizado além da conta principal.
            </div>
          ) : (
            <div className="divide-y divide-slate-200">
              {admins.map((admin) => (
                <div
                  key={admin.id}
                  className="flex items-center justify-between gap-3 px-5 py-3 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-900 truncate">{admin.displayName}</p>
                    <p className="font-mono text-[11px] text-slate-500 truncate">{admin.id}</p>
                  </div>
                  <button
                    type="button"
                    disabled={removingAdminUid === admin.id}
                    onClick={() => void handleRemoveSupervisor(admin)}
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-rose-700 hover:bg-rose-50 disabled:opacity-50 shrink-0"
                  >
                    {removingAdminUid === admin.id ? 'Removendo...' : 'Revogar'}
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
      {/* Edit Employee Modal */}
      {editingEmployee && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-employee-modal-title"
        >
          <div className="w-full max-w-3xl rounded-xl border border-slate-200 bg-white shadow-xl overflow-hidden max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
              <div>
                <h3
                  id="edit-employee-modal-title"
                  className="font-display text-base font-bold text-slate-900"
                >
                  Editar Funcionário — {monthTitle}
                </h3>
                <p className="mt-0.5 text-xs text-slate-500">
                  Atualize os dados cadastrais ou clique nos dias do calendário abaixo para ajustar a escala.
                </p>
              </div>
              <button
                type="button"
                onClick={handleCloseEditEmployee}
                aria-label="Fechar janela de edição"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form
              onSubmit={handleSaveEditEmployee}
              className="flex flex-col flex-1 overflow-hidden"
            >
              <div className="p-5 space-y-5 overflow-y-auto">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label
                      htmlFor="edit-emp-name"
                      className="block text-xs font-semibold text-slate-700 mb-1"
                    >
                      Nome do funcionário
                    </label>
                    <input
                      id="edit-emp-name"
                      type="text"
                      required
                      maxLength={80}
                      value={editingEmployee.employeeName}
                      onChange={(e) =>
                        setEditingEmployee((prev) =>
                          prev ? { ...prev, employeeName: e.target.value } : prev
                        )
                      }
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#143B63] focus:outline-none focus:ring-2 focus:ring-[#143B63]/15"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="edit-emp-dept"
                      className="block text-xs font-semibold text-slate-700 mb-1"
                    >
                      Equipe / Grupo
                    </label>
                    <input
                      id="edit-emp-dept"
                      type="text"
                      list="admin-team-groups-list"
                      maxLength={60}
                      value={editingEmployee.department}
                      onChange={(e) =>
                        setEditingEmployee((prev) =>
                          prev ? { ...prev, department: e.target.value } : prev
                        )
                      }
                      placeholder="Ex.: Sala do transporte"
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#143B63] focus:outline-none focus:ring-2 focus:ring-[#143B63]/15"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="edit-emp-shift"
                      className="block text-xs font-semibold text-slate-700 mb-1"
                    >
                      Turno
                    </label>
                    <input
                      id="edit-emp-shift"
                      type="text"
                      maxLength={40}
                      value={editingEmployee.shift}
                      onChange={(e) =>
                        setEditingEmployee((prev) =>
                          prev ? { ...prev, shift: e.target.value } : prev
                        )
                      }
                      placeholder="Ex.: 08:00 - 17:00"
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#143B63] focus:outline-none focus:ring-2 focus:ring-[#143B63]/15"
                    />
                  </div>
                </div>

                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                      <CalendarDays className="h-3.5 w-3.5 text-[#143B63]" />
                      Calendário de {monthTitle} (clique no dia para alternar)
                    </span>

                    <div className="flex flex-wrap items-center gap-2">
                      {schedules.length > 1 && (
                        <button
                          type="button"
                          onClick={() => {
                            setShowCopyFromPicker((prev) => !prev);
                            setCopyFromSearch('');
                          }}
                          className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                            showCopyFromPicker
                              ? 'border-[#143B63] bg-[#143B63] text-white'
                              : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 hover:text-[#143B63]'
                          }`}
                        >
                          <Copy className="h-3.5 w-3.5" />
                          Copiar de
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Copy From Searchable Picker */}
                  {showCopyFromPicker && (
                    <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-800">
                          Copiar escala de outro colaborador ({monthTitle})
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setShowCopyFromPicker(false);
                            setCopyFromSearch('');
                          }}
                          aria-label="Fechar busca de cópia"
                          className="text-slate-400 hover:text-slate-700"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>

                      <div className="relative">
                        <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
                        <input
                          type="text"
                          autoFocus
                          value={copyFromSearch}
                          onChange={(e) => setCopyFromSearch(e.target.value)}
                          placeholder="Pesquisar colaborador por nome ou equipe..."
                          className="w-full rounded-lg border border-slate-300 bg-white pl-8 pr-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#143B63] focus:outline-none focus:ring-2 focus:ring-[#143B63]/15"
                        />
                      </div>

                      {copyFromCandidates.length === 0 ? (
                        <p className="py-2 text-center text-xs text-slate-500">
                          Nenhum outro colaborador encontrado para "{copyFromSearch}".
                        </p>
                      ) : (
                        <div className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white max-h-44 overflow-y-auto">
                          {copyFromCandidates.map((cand) => {
                            const candDays = draftDaysMap[cand.id] ?? cand.days;
                            let offCount = 0;
                            for (let d = 1; d <= totalDays; d++) {
                              if (candDays[String(d)] === 'F') offCount++;
                            }
                            return (
                              <button
                                key={cand.id}
                                type="button"
                                onClick={() => handleCopyScheduleFromEmployee(cand)}
                                className="w-full flex items-center justify-between gap-3 px-3 py-2 text-left text-xs hover:bg-slate-50 transition-colors"
                              >
                                <div className="min-w-0">
                                  <p className="font-semibold text-slate-900 truncate">
                                    {cand.employeeName}
                                  </p>
                                  {(cand.department || cand.shift) && (
                                    <p className="text-[11px] text-slate-500 truncate">
                                      {[cand.department, cand.shift].filter(Boolean).join(' · ')}
                                    </p>
                                  )}
                                </div>
                                <span className="shrink-0 text-[11px] font-medium text-[#143B63]">
                                  {offCount} folgas · Copiar
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}

                  {copiedFromNotice && (
                    <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900">
                      <span className="inline-flex items-center gap-1.5">
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-700" />
                        Escala copiada de <strong>{copiedFromNotice}</strong>. Ajuste se precisar e clique em Salvar alterações.
                      </span>
                      <button
                        type="button"
                        onClick={() => setCopiedFromNotice(null)}
                        aria-label="Fechar aviso de cópia"
                        className="text-emerald-700 opacity-70 hover:opacity-100"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-600">
                    {SCHEDULE_CODE_CYCLE.map((code) => {
                      const meta = SCHEDULE_DAY_META[code];
                      return (
                        <span key={code} className="inline-flex items-center gap-1">
                          <span className={`h-2 w-2 rounded-xs ${meta.legendDotClass}`} />
                          <strong className="font-mono text-slate-900">{code}</strong>
                          <span>{meta.label}</span>
                        </span>
                      );
                    })}
                  </div>

                  <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                    <div className="grid grid-cols-7 border-b border-slate-200 bg-slate-50/80 text-center text-xs font-semibold text-slate-600">
                      {WEEKDAY_HEADERS.map((wd) => (
                        <div key={wd} className="py-2">
                          {wd}
                        </div>
                      ))}
                    </div>

                    <div className="grid grid-cols-7 gap-px bg-slate-200">
                      {Array.from({ length: firstWeekday }).map((_, idx) => (
                        <div
                          key={`edit-empty-start-${idx}`}
                          className="min-h-14 sm:min-h-[4.5rem] bg-slate-50/70 p-1.5 sm:p-2"
                        />
                      ))}

                      {monthDaysInfo.map((d) => {
                        const code: ScheduleDayCode = editingEmployee.days[d.key] || 'T';
                        const meta = SCHEDULE_DAY_META[code];
                        return (
                          <button
                            key={d.key}
                            type="button"
                            onClick={() => handleToggleEditModalDay(d.key)}
                            title={`Dia ${d.label} (${WEEKDAY_HEADERS[d.weekday]}): ${meta.label} — clique para alternar`}
                            className={`min-h-14 sm:min-h-[4.5rem] p-1.5 sm:p-2 flex flex-col justify-between text-left transition-colors hover:brightness-[0.97] focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#143B63] ${
                              meta.cellBg
                            } ${d.isToday ? 'ring-2 ring-inset ring-[#143B63]' : ''}`}
                          >
                            <div className="flex items-center justify-between gap-0.5 w-full">
                              <span
                                className={`font-mono text-xs font-semibold tabular-nums ${
                                  d.isToday ? 'text-[#143B63]' : 'text-slate-900'
                                }`}
                              >
                                {d.label}
                              </span>
                              {d.isToday && (
                                <span className="hidden sm:inline text-[10px] font-semibold tracking-wide text-[#143B63]">
                                  Hoje
                                </span>
                              )}
                            </div>

                            <div className="mt-1.5">
                              <span
                                className={`inline-block text-[10px] sm:text-[11px] leading-tight ${meta.badgeClass}`}
                              >
                                <span className="sm:hidden">{meta.shortLabel}</span>
                                <span className="hidden sm:inline">
                                  {code === 'BH' ? 'BH' : meta.label}
                                </span>
                              </span>
                            </div>
                          </button>
                        );
                      })}

                      {Array.from({ length: trailingEmptyDays }).map((_, idx) => (
                        <div
                          key={`edit-empty-end-${idx}`}
                          className="min-h-14 sm:min-h-[4.5rem] bg-slate-50/70 p-1.5 sm:p-2"
                        />
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3">
                <button
                  type="button"
                  onClick={handleCloseEditEmployee}
                  className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 transition-colors"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingEdit}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#143B63] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0F2F50] disabled:opacity-60 transition-colors"
                >
                  <Save className="h-3.5 w-3.5" />
                  {savingEdit ? 'Salvando...' : 'Salvar alterações'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
