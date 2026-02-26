import {
    collection,
    collectionGroup,
    doc,
    getDoc,
    onSnapshot,
    query,
    serverTimestamp,
    setDoc,
    where,
} from 'firebase/firestore';
import { db } from '../firebase/firebaseConfig';
import { resolveDeptCode } from './todoHelpers';

// ─── Field Standardization Helpers ───────────────────────────────────
/**
 * Standardize department to uppercase, trimmed.
 * e.g. " it " → "IT", "Computer Science" → "COMPUTER SCIENCE"
 */
export const standardizeDept = (raw) => (raw || '').toString().trim().toUpperCase();

/**
 * Standardize year to "Year N" format.
 * Accepts: 1, "1", "Year 1", "year_1", "Year_1", "3rd Year" etc.
 */
export const standardizeYear = (raw) => {
    if (!raw) return '';
    const str = raw.toString().trim();
    const match = str.match(/(\d+)/);
    if (!match) return str;
    return `Year ${match[1]}`;
};

/**
 * Standardize batch (joining year) — digits only, trimmed.
 */
export const standardizeBatch = (raw) => {
    if (!raw) return '';
    return raw.toString().trim().replace(/[^0-9]/g, '');
};

/**
 * Standardize semester — trimmed, or empty string if falsy.
 */
export const standardizeSemester = (raw) => {
    if (!raw) return '';
    return raw.toString().trim();
};

// ─── Legacy class ID builder (kept for backward compatibility) ───────
/**
 * Builds a unique class identifier
 * Format: {department}_{joiningYear}_{section}
 * Example: CSE_2023_CR-1
 * @deprecated Use moduleCoverage path segments instead
 */
export const buildClassId = (department, joiningYear, section) => {
    if (!department || !joiningYear) return null;
    const cleanDept = department.trim().toUpperCase();
    const cleanYear = (joiningYear || '').toString().replace(/[^0-9]/g, '');
    const cleanSection = (section || 'A').trim().replace(/\s+/g, '-');
    return `${cleanDept}_${cleanYear}_${cleanSection}`;
};

// ─── Module Coverage Path Builder ────────────────────────────────────
/**
 * Builds a composite document ID for moduleCoverage.
 * Format: DEPT_Year N_BATCH_SEM
 * Example: IT_Year 1_2025__default
 */
export const buildModuleCoverageId = (department, year, batch, semester) => {
    const dept = standardizeDept(department);
    const yr = standardizeYear(year);
    const bt = standardizeBatch(batch);
    const sem = standardizeSemester(semester) || '_default';
    if (!dept || !yr || !bt) return null;
    return `${dept}_${yr}_${bt}_${sem}`;
};

/**
 * Returns Firestore collection reference for moduleCoverage subjects.
 * Path: moduleCoverage/{compositeId}/subjects  (3 segments = odd ✓)
 */
export const getModuleCoverageSubjectsRef = (department, year, batch, semester) => {
    const compositeId = buildModuleCoverageId(department, year, batch, semester);
    if (!compositeId) {
        console.warn('[ModuleCoverage] Missing path params:', { department, year, batch, semester });
        return null;
    }
    return collection(db, 'moduleCoverage', compositeId, 'subjects');
};

/**
 * Returns Firestore doc reference for a single subject in moduleCoverage.
 * Path: moduleCoverage/{compositeId}/subjects/{subjectId}  (4 segments = even ✓)
 */
export const getModuleCoverageDocRef = (department, year, batch, semester, subjectId) => {
    const compositeId = buildModuleCoverageId(department, year, batch, semester);
    if (!compositeId || !subjectId) return null;
    return doc(db, 'moduleCoverage', compositeId, 'subjects', subjectId);
};

// ─── Timetable Subscription (unchanged — already correct) ───────────
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/**
 * Subscribes to unique subjects in the timetable for a specific class.
 * Reads using collectionGroup("slots") to find all instances.
 * Filters by department, year, semester and joiningYear (batch).
 */
export const subscribeTimetableSubjects = (department, yearLevel, semesterId, joiningYear, section, onSubjectsChanged) => {
    const dept = resolveDeptCode(department);
    const year = standardizeYear(yearLevel);
    const sem = standardizeSemester(semesterId);
    const batch = standardizeBatch(joiningYear);

    if (!dept || !year) {
        console.warn('[ModuleCoverage] subscribeTimetableSubjects: missing department or yearLevel');
        return () => { };
    }

    console.log(`[ModuleCoverage] Subscribing to timetable via collectionGroup: dept=${dept}, year=${year}, sem=${sem}, batch=${batch}`);

    const slotsGroupRef = collectionGroup(db, 'slots');

    // We filter by department and year (which are standardized in our slots)
    // If batch/semester are present in slot docs, we filter by them too.
    const q = query(
        slotsGroupRef,
        where('department', '==', dept),
        where('year', '==', year)
    );

    return onSnapshot(q, async (snap) => {
        const subjectMap = new Map();

        console.log(`[ModuleCoverage] Received ${snap.docs.length} slots from collectionGroup query`);

        snap.docs.forEach(doc => {
            const slot = doc.data();

            // Apply additional filtering client-side if not indexed or missing in query
            const slotSem = standardizeSemester(slot.semesterId || slot.semester || '');
            const slotBatch = standardizeBatch(slot.batch || slot.joiningYear || '');

            // If semester/batch are provided, we should filter by them
            if (sem && slotSem && slotSem !== sem) return;
            if (batch && slotBatch && slotBatch !== batch) return;

            const sId = slot.subjectId || slot.subjectCode;
            if (sId && !subjectMap.has(sId)) {
                subjectMap.set(sId, {
                    id: sId,
                    subjectName: slot.subjectFullName || slot.subjectName || sId,
                    subjectCode: slot.subjectCode || slot.subjectCode || sId,
                    department: slot.department || dept,
                    year: slot.year || year,
                    batch: slotBatch || batch,
                    semester: slotSem || sem
                });
            }
        });

        const uniqueSubjects = Array.from(subjectMap.values());
        console.log(`[ModuleCoverage] Unique subjects found: ${uniqueSubjects.length}`);

        onSubjectsChanged(uniqueSubjects);

        // Auto-sync to moduleCoverage
        if (uniqueSubjects.length > 0) {
            await syncSubjectsFromTimetable(dept, year, batch, sem, uniqueSubjects);
        }
    }, (err) => {
        console.error('[ModuleCoverage] collectionGroup error:', err);
        onSubjectsChanged([]);
    });
};

// ─── Sync Subjects from Timetable ───────────────────────────────────
/**
 * Creates moduleCoverage docs for timetable subjects if they don't exist.
 * Preserves existing progress. Should be called on every screen load.
 *
 * @param {string} department
 * @param {string} year       e.g. "Year 1"
 * @param {string} batch      e.g. "2025"
 * @param {string} semester
 * @param {Array}  subjects   Array of { id, subjectName, subjectCode, ... }
 */
export const syncSubjectsFromTimetable = async (department, year, batch, semester, subjects) => {
    if (!subjects || subjects.length === 0) return;

    const dept = standardizeDept(department);
    const yr = standardizeYear(year);
    const bt = standardizeBatch(batch);
    const sem = standardizeSemester(semester) || '_default';
    const compositeId = buildModuleCoverageId(dept, yr, bt, sem);

    console.log(`[ModuleCoverage] Syncing ${subjects.length} subjects → moduleCoverage/${compositeId}/subjects`);

    for (const sub of subjects) {
        const docRef = getModuleCoverageDocRef(dept, yr, bt, sem, sub.id);
        if (!docRef) continue;
        try {
            const snap = await getDoc(docRef);
            if (!snap.exists()) {
                console.log(`[ModuleCoverage] Creating doc for ${sub.subjectName} (${sub.id})`);
                await setDoc(docRef, {
                    id: sub.id,
                    subjectName: sub.subjectName || sub.id,
                    subjectCode: sub.subjectCode || sub.id,
                    department: dept,
                    year: yr,
                    batch: bt,
                    semester: sem,
                    module1: false,
                    module2: false,
                    module3: false,
                    module4: false,
                    module5: false,
                    completedCount: 0,
                    lastUpdatedAt: serverTimestamp(),
                    initializedAt: serverTimestamp(),
                });
            }
        } catch (err) {
            console.error(`[ModuleCoverage] Error syncing ${sub.id}:`, err);
        }
    }
    console.log(`[ModuleCoverage] Sync complete for ${compositeId}`);
};

// ─── Toggle Module Completion ────────────────────────────────────────
/**
 * Toggle a single module's completion status.
 * Writes to: moduleCoverage/{dept}/{year}/{batch}/{semester}/subjects/{subjectId}
 *
 * @param {string} department
 * @param {string} year
 * @param {string} batch
 * @param {string} semester
 * @param {string} subjectId
 * @param {number} moduleNo    1-5
 * @param {boolean} completed  new value
 * @param {string} uid         who toggled
 */
export const toggleModuleCompletion = async (department, year, batch, semester, subjectId, moduleNo, completed, uid) => {
    const ref = getModuleCoverageDocRef(department, year, batch, semester, subjectId);
    if (!ref || !subjectId || !moduleNo) return;

    try {
        const snap = await getDoc(ref);
        const current = snap.exists() ? snap.data() : {};

        const update = {
            [`module${moduleNo}`]: completed,
            updatedBy: uid,
            updatedAt: serverTimestamp(),
            lastUpdatedAt: serverTimestamp(),
        };

        // Recalculate completedCount
        const moduleState = {};
        for (let i = 1; i <= 5; i++) {
            moduleState[i] = i === moduleNo ? completed : (current[`module${i}`] || false);
        }
        update.completedCount = Object.values(moduleState).filter(Boolean).length;

        await setDoc(ref, update, { merge: true });
        console.log(`[ModuleCoverage] ${subjectId} module${moduleNo} → ${completed} (${update.completedCount}/5)`);
    } catch (err) {
        console.error('[ModuleCoverage] Toggle error:', err);
        throw err;
    }
};

// ─── Subscribe to Module Coverage ────────────────────────────────────
/**
 * Subscribe to module coverage for all subjects.
 * Listens to: moduleCoverage/{dept}/{year}/{batch}/{semester}/subjects/
 * @returns unsubscribe function
 */
export const subscribeToModuleCoverage = (department, year, batch, semester, onChange) => {
    const colRef = getModuleCoverageSubjectsRef(department, year, batch, semester);
    if (!colRef) {
        onChange([]);
        return () => { };
    }

    return onSnapshot(colRef, (snap) => {
        const subjects = snap.docs.map(d => ({
            id: d.id,
            ...(d.data() || {}),
        }));
        onChange(subjects);
    }, (err) => {
        console.warn('[ModuleCoverage] Subscription error:', err.message);
        onChange([]);
    });
};

// ─── Backward-compat aliases ─────────────────────────────────────────
/** @deprecated Use initModuleCoverageDoc / syncSubjectsFromTimetable instead */
export const initModuleProgressDoc = async (classId, subjectId, subjectName, subjectCode, metadata = {}) => {
    if (!metadata.department || !metadata.year || !metadata.batch) {
        console.warn('[ModuleCoverage] initModuleProgressDoc fallback — missing metadata, skipping');
        return;
    }
    const subjects = [{ id: subjectId, subjectName, subjectCode }];
    await syncSubjectsFromTimetable(metadata.department, metadata.year, metadata.batch, metadata.semester || '', subjects);
};

/** @deprecated Use subscribeToModuleCoverage instead */
export const subscribeToModuleProgress = (classId, onChange) => {
    console.warn('[ModuleCoverage] subscribeToModuleProgress is deprecated — use subscribeToModuleCoverage');
    onChange([]);
    return () => { };
};
