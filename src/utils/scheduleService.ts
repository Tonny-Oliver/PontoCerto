import { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  BOOTSTRAPPED_ADMIN_EMAIL,
  db,
  handleFirestoreError,
  OperationType,
} from '../firebase';
import {
  EmployeeScheduleRecord,
  ParsedMonthBlock,
  ParsedSpreadsheetRow,
  ScheduleDayCode,
} from '../types/schedule';
import {
  buildScheduleDocId,
  normalizeEmployeeName,
  sanitizeField,
} from './scheduleSpreadsheet';

export interface SupervisorAdminRecord {
  id: string;
  displayName: string;
  role: 'admin';
  createdBy: string;
}

export function isBootstrappedSupervisor(user: User | null): boolean {
  return Boolean(
    user &&
      user.emailVerified &&
      user.email?.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase()
  );
}

export async function checkIsSupervisor(user: User | null): Promise<boolean> {
  if (!user) {
    return false;
  }
  if (isBootstrappedSupervisor(user)) {
    return true;
  }
  try {
    const adminSnap = await getDoc(doc(db, 'admins', user.uid));
    return adminSnap.exists();
  } catch (error) {
    console.error('Erro ao verificar permissão de encarregado:', error);
    return false;
  }
}

export function subscribeAdmins(
  onData: (admins: SupervisorAdminRecord[]) => void,
  onError: (message: string) => void
): () => void {
  const q = query(collection(db, 'admins'), where('role', '==', 'admin'));
  return onSnapshot(
    q,
    (snapshot) => {
      const items: SupervisorAdminRecord[] = snapshot.docs.map((snap) => {
        const data = snap.data();
        return {
          id: snap.id,
          displayName: String(data.displayName ?? ''),
          role: 'admin',
          createdBy: String(data.createdBy ?? ''),
        };
      });
      items.sort((a, b) => a.displayName.localeCompare(b.displayName, 'pt-BR'));
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'admins');
      } catch {
        onError('Não foi possível carregar a lista de encarregados autorizados.');
      }
    }
  );
}

const VALID_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;

export async function addSupervisorAdmin(
  adminUid: string,
  displayName: string,
  creatorUid: string
): Promise<void> {
  const cleanUid = adminUid.trim();
  const cleanName = sanitizeField(displayName, 80);

  if (!VALID_ID_REGEX.test(cleanUid)) {
    throw new Error('UID inválido. Copie o UID exatamente como aparece no Firebase Console.');
  }
  if (cleanName.length < 2) {
    throw new Error('Informe um nome de exibição com pelo menos 2 caracteres.');
  }

  const ref = doc(db, 'admins', cleanUid);
  try {
    await setDoc(ref, {
      displayName: cleanName,
      role: 'admin',
      createdBy: creatorUid,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `admins/${cleanUid}`);
  }
}

export async function removeSupervisorAdmin(adminUid: string): Promise<void> {
  const cleanUid = adminUid.trim();
  if (!VALID_ID_REGEX.test(cleanUid)) {
    throw new Error('UID inválido.');
  }
  const ref = doc(db, 'admins', cleanUid);
  try {
    await deleteDoc(ref);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `admins/${cleanUid}`);
  }
}

export function subscribeMonthSchedules(
  monthKey: string,
  onData: (schedules: EmployeeScheduleRecord[]) => void,
  onError: (message: string) => void
): () => void {
  const q = query(
    collection(db, 'schedules'),
    where('monthKey', '==', monthKey),
    where('isPublished', '==', true)
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const items: EmployeeScheduleRecord[] = snapshot.docs.map((snap) => {
        const data = snap.data();
        return {
          id: snap.id,
          monthKey: String(data.monthKey ?? monthKey),
          employeeName: String(data.employeeName ?? ''),
          normalizedName: String(data.normalizedName ?? ''),
          department: String(data.department ?? ''),
          shift: String(data.shift ?? ''),
          days: (data.days as Record<string, ScheduleDayCode>) || {},
          isPublished: Boolean(data.isPublished),
          updatedBy: String(data.updatedBy ?? ''),
        };
      });

      items.sort((a, b) => a.employeeName.localeCompare(b.employeeName, 'pt-BR'));
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, `schedules?monthKey=${monthKey}`);
      } catch {
        onError('Não foi possível carregar as escalas deste mês no momento.');
      }
    }
  );
}

export interface SaveEmployeeInput {
  id?: string;
  monthKey: string;
  employeeName: string;
  department: string;
  shift: string;
  days: Record<string, ScheduleDayCode>;
}

export async function saveEmployeeSchedule(
  input: SaveEmployeeInput,
  uid: string,
  isExisting: boolean
): Promise<string> {
  const employeeName = sanitizeField(input.employeeName, 80);
  const normalizedName = normalizeEmployeeName(employeeName);
  const department = sanitizeField(input.department, 60);
  const shift = sanitizeField(input.shift, 40);
  const docId = input.id || buildScheduleDocId(input.monthKey, employeeName);
  const ref = doc(db, 'schedules', docId);

  try {
    if (isExisting) {
      await updateDoc(ref, {
        employeeName,
        normalizedName,
        department,
        shift,
        days: input.days,
        isPublished: true,
        updatedBy: uid,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        monthKey: input.monthKey,
        employeeName,
        normalizedName,
        department,
        shift,
        days: input.days,
        isPublished: true,
        updatedBy: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return docId;
  } catch (error) {
    handleFirestoreError(
      error,
      isExisting ? OperationType.UPDATE : OperationType.CREATE,
      `schedules/${docId}`
    );
  }
}

export async function publishImportedSchedules(
  monthKey: string,
  rows: ParsedSpreadsheetRow[],
  existingIds: Set<string>,
  uid: string
): Promise<void> {
  const CHUNK_SIZE = 400;

  try {
    for (let i = 0; i < rows.length; i += CHUNK_SIZE) {
      const chunk = rows.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);

      for (const row of chunk) {
        const ref = doc(db, 'schedules', row.docId);
        if (existingIds.has(row.docId)) {
          batch.update(ref, {
            employeeName: row.employeeName,
            normalizedName: row.normalizedName,
            department: row.department,
            shift: row.shift,
            days: row.days,
            isPublished: true,
            updatedBy: uid,
            updatedAt: serverTimestamp(),
          });
        } else {
          batch.set(ref, {
            monthKey,
            employeeName: row.employeeName,
            normalizedName: row.normalizedName,
            department: row.department,
            shift: row.shift,
            days: row.days,
            isPublished: true,
            updatedBy: uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      }

      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `schedules/${monthKey}_batch`);
  }
}

export async function publishMultiMonthSchedules(
  blocks: ParsedMonthBlock[],
  uid: string
): Promise<{ monthCount: number; totalRecords: number }> {
  const activeBlocks = blocks.filter((b) => b.rows.length > 0);
  if (activeBlocks.length === 0) {
    return { monthCount: 0, totalRecords: 0 };
  }

  const uniqueMonthKeys = Array.from(new Set(activeBlocks.map((b) => b.monthKey)));

  // Fetch existing published doc IDs per distinct monthKey so updates preserve createdAt
  const existingIds = new Set<string>();
  try {
    await Promise.all(
      uniqueMonthKeys.map(async (targetMonthKey) => {
        const q = query(
          collection(db, 'schedules'),
          where('monthKey', '==', targetMonthKey),
          where('isPublished', '==', true)
        );
        const snap = await getDocs(q);
        snap.forEach((docSnap) => existingIds.add(docSnap.id));
      })
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'schedules/multi_month_lookup');
  }

  // Deduplicate by docId across tabs so Firestore writeBatch never writes the same doc twice
  const dedupedOpsMap = new Map<string, { monthKey: string; row: ParsedSpreadsheetRow }>();
  for (const block of activeBlocks) {
    for (const row of block.rows) {
      dedupedOpsMap.set(row.docId, { monthKey: block.monthKey, row });
    }
  }
  const allOperations = Array.from(dedupedOpsMap.values());

  const CHUNK_SIZE = 400;
  try {
    for (let i = 0; i < allOperations.length; i += CHUNK_SIZE) {
      const chunk = allOperations.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);

      for (const { monthKey, row } of chunk) {
        const ref = doc(db, 'schedules', row.docId);
        if (existingIds.has(row.docId)) {
          batch.update(ref, {
            employeeName: row.employeeName,
            normalizedName: row.normalizedName,
            department: row.department,
            shift: row.shift,
            days: row.days,
            isPublished: true,
            updatedBy: uid,
            updatedAt: serverTimestamp(),
          });
        } else {
          batch.set(ref, {
            monthKey,
            employeeName: row.employeeName,
            normalizedName: row.normalizedName,
            department: row.department,
            shift: row.shift,
            days: row.days,
            isPublished: true,
            updatedBy: uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      }

      await batch.commit();
    }

    return {
      monthCount: uniqueMonthKeys.length,
      totalRecords: allOperations.length,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'schedules/multi_month_batch');
  }
}

export interface BatchHolidayAdjustmentInput {
  schedules: EmployeeScheduleRecord[];
  dayKeys: string[];
  totalDaysInMonth: number;
  mode: 'apply' | 'remove';
  preserveOtherSpecialCodes?: boolean;
  uid: string;
}

export interface BatchHolidayAdjustmentResult {
  updatedCount: number;
  preservedOffCount: number;
  preservedOtherCount: number;
  unchangedCount: number;
  updatedDaysByScheduleId: Record<string, Record<string, ScheduleDayCode>>;
}

export async function batchAdjustHolidayForSchedules({
  schedules,
  dayKeys,
  totalDaysInMonth,
  mode,
  preserveOtherSpecialCodes = true,
  uid,
}: BatchHolidayAdjustmentInput): Promise<BatchHolidayAdjustmentResult> {
  const validDayKeys = Array.from(
    new Set(
      dayKeys
        .map((k) => Number(k))
        .filter(
          (n) => Number.isInteger(n) && n >= 1 && n <= Math.min(31, totalDaysInMonth)
        )
        .map((n) => String(n))
    )
  );

  if (schedules.length === 0 || validDayKeys.length === 0) {
    return {
      updatedCount: 0,
      preservedOffCount: 0,
      preservedOtherCount: 0,
      unchangedCount: 0,
      updatedDaysByScheduleId: {},
    };
  }

  let preservedOffCount = 0;
  let preservedOtherCount = 0;
  let unchangedCount = 0;

  const pendingUpdates: Array<{
    id: string;
    days: Record<string, ScheduleDayCode>;
  }> = [];
  const updatedDaysByScheduleId: Record<string, Record<string, ScheduleDayCode>> = {};

  for (const schedule of schedules) {
    const nextDays: Record<string, ScheduleDayCode> = {};
    for (const [k, v] of Object.entries(schedule.days)) {
      const dayNum = Number(k);
      if (Number.isInteger(dayNum) && dayNum >= 1 && dayNum <= Math.min(31, totalDaysInMonth)) {
        nextDays[String(dayNum)] = v;
      }
    }

    let scheduleChanged = false;

    for (const dayKey of validDayKeys) {
      const currentCode: ScheduleDayCode = nextDays[dayKey] || 'T';

      if (mode === 'apply') {
        // Hard rule: scheduled day off (F / DS) ALWAYS prevails over holiday
        if (currentCode === 'F') {
          preservedOffCount++;
          continue;
        }
        if (currentCode === 'FR') {
          unchangedCount++;
          continue;
        }
        if (
          preserveOtherSpecialCodes &&
          (currentCode === 'FE' || currentCode === 'A' || currentCode === 'BH')
        ) {
          preservedOtherCount++;
          continue;
        }
        nextDays[dayKey] = 'FR';
        scheduleChanged = true;
      } else {
        if (currentCode === 'FR') {
          nextDays[dayKey] = 'T';
          scheduleChanged = true;
        } else if (currentCode === 'F') {
          preservedOffCount++;
        } else {
          unchangedCount++;
        }
      }
    }

    if (scheduleChanged) {
      pendingUpdates.push({ id: schedule.id, days: nextDays });
      updatedDaysByScheduleId[schedule.id] = nextDays;
    }
  }

  const CHUNK_SIZE = 400;
  try {
    for (let i = 0; i < pendingUpdates.length; i += CHUNK_SIZE) {
      const chunk = pendingUpdates.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);

      for (const item of chunk) {
        const ref = doc(db, 'schedules', item.id);
        batch.update(ref, {
          days: item.days,
          updatedBy: uid,
          updatedAt: serverTimestamp(),
        });
      }

      await batch.commit();
    }

    return {
      updatedCount: pendingUpdates.length,
      preservedOffCount,
      preservedOtherCount,
      unchangedCount,
      updatedDaysByScheduleId,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'schedules/holiday_batch_adjust');
  }
}

export async function deleteEmployeeSchedule(scheduleId: string): Promise<void> {
  const ref = doc(db, 'schedules', scheduleId);
  try {
    await deleteDoc(ref);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `schedules/${scheduleId}`);
  }
}
