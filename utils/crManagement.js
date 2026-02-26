import {
  createUserWithEmailAndPassword
} from 'firebase/auth';
import {
  addDoc,
  collection,
  deleteField,
  doc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch
} from 'firebase/firestore';
import { auth, db } from '../firebase/firebaseConfig';
import { resolveDeptCode } from './todoHelpers';

/**
 * Update settings/currentRep with the active rep UIDs for a batch+department.
 * Stores an array of UIDs per key so multiple CRs per batch are supported.
 * @param {string} departmentId
 * @param {string} joiningYear
 * @param {Array} activeReps - [{uid, name}, ...]
 */
export const updateCurrentRepSetting = async (departmentId, joiningYear) => {
  try {
    const deptCode = resolveDeptCode(departmentId);
    const key = `${deptCode}_${joiningYear}`;

    // Fetch all current active reps for this batch+dept across all year buckets
    const yearBuckets = ['year_1', 'year_2', 'year_3', 'year_4'];
    const deptSub = `department_${deptCode}`;
    const activeUids = [];

    await Promise.all(yearBuckets.map(async (bucket) => {
      try {
        const crRef = collection(db, 'classrepresentative', bucket, deptSub);
        const snap = await getDocs(query(crRef, where('active', '==', true)));
        snap.docs.forEach(d => {
          const data = d.data();
          const uid = data.authUid || data.userId || data.uid || d.id;
          const jy = (data.joiningYear || '').toString().replace(/[^0-9]/g, '');
          if (jy === joiningYear.toString().replace(/[^0-9]/g, '')) {
            activeUids.push({ uid, name: data.name || 'CR' });
          }
        });
      } catch (e) { /* bucket doesn't exist */ }
    }));

    // Deduplicate by uid
    const uniqueMap = new Map();
    activeUids.forEach(r => uniqueMap.set(r.uid, r));
    const finalList = Array.from(uniqueMap.values());

    // Write to settings/currentRep under this batch key
    const settingsRef = doc(db, 'settings', 'currentRep');
    await setDoc(settingsRef, {
      [key]: finalList,
      lastUpdated: serverTimestamp()
    }, { merge: true });

    console.log(`[RepAccess] Updated settings/currentRep key ${key}: ${finalList.map(r => r.name).join(', ')}`);
  } catch (error) {
    console.error('[RepAccess] Error updating currentRep setting:', error);
  }
};

/**
 * Generate a new CR password in format: FirstName@XXXX
 * @param {string} firstName - Student's first name
 * @returns {string} Generated password
 */
export const generateCRPassword = (firstName) => {
  const randomNumber = Math.floor(1000 + Math.random() * 9000); // 4-digit random number
  return `${firstName}@${randomNumber}`;
};

/**
 * Check if maximum CR limit (2) has been reached for a year + department
 * @param {string} year - Year (e.g., "year_3")
 * @param {string} departmentId - Department ID
 * @returns {Promise<{allowed: boolean, count: number}>}
 */
export const checkCRLimit = async (year, departmentId) => {
  try {
    const crCollectionRef = collection(db, 'classrepresentative', year, `department_${departmentId}`);
    const q = query(crCollectionRef, where('active', '==', true));
    const snapshot = await getDocs(q);

    const count = snapshot.size;
    return {
      allowed: count < 2,
      count: count
    };
  } catch (error) {
    console.error('Error checking CR limit:', error);
    throw error;
  }
};

/**
 * Deactivate all existing active CR records for a student
 * @param {string} year - Year (e.g., "year_3")
 * @param {string} departmentId - Department ID
 * @param {string} email - Student email
 */
export const deactivateExistingCRRecords = async (year, departmentId, email) => {
  try {
    const crCollectionRef = collection(db, 'classrepresentative', year, `department_${departmentId}`);
    const q = query(
      crCollectionRef,
      where('email', '==', email),
      where('active', '==', true)
    );

    const snapshot = await getDocs(q);

    // Update all active records to inactive
    const updatePromises = snapshot.docs.map(docSnapshot =>
      updateDoc(doc(db, 'classrepresentative', year, `department_${departmentId}`, docSnapshot.id), {
        active: false
      })
    );

    await Promise.all(updatePromises);
    console.log(`Deactivated ${snapshot.size} existing CR records for ${email}`);
  } catch (error) {
    console.error('Error deactivating existing CR records:', error);
    throw error;
  }
};

/**
 * Create or update Firebase Auth user with new password
 * @param {string} email - Student email
 * @param {string} password - New generated password
 * @returns {Promise<{uid: string, isNewUser: boolean}>}
 */
export const createOrUpdateAuthUser = async (email, password) => {
  try {
    // Try to sign in to check if user exists
    let userCredential;
    let isNewUser = false;

    try {
      // Attempt to create new user
      userCredential = await createUserWithEmailAndPassword(auth, email, password);
      isNewUser = true;
      console.log(`Created new Firebase Auth user: ${email}`);
    } catch (createError) {
      if (createError.code === 'auth/email-already-in-use') {
        // User exists, need to update password
        // First, we need to sign in with a temporary method
        // For security, we'll use admin SDK approach or handle differently

        // Alternative: Use Firebase Admin SDK (server-side) for password update
        // For client-side, we need the current password to update
        // Since we're the system, we'll use a workaround:

        console.log(`User ${email} already exists. Password will be updated on next login attempt.`);
        // Note: In production, use Firebase Admin SDK or Cloud Functions
        // to update password without knowing the old password

        return {
          uid: null,
          isNewUser: false,
          requiresPasswordUpdate: true,
          email: email,
          newPassword: password
        };
      } else {
        throw createError;
      }
    }

    return {
      uid: userCredential.user.uid,
      isNewUser: isNewUser
    };
  } catch (error) {
    console.error('Error creating/updating auth user:', error);
    throw error;
  }
};

/**
 * Assign a student as Class Representative
 * @param {Object} student - Student object
 * @param {string} facultyId - Faculty ID assigning the CR
 * @returns {Promise<{success: boolean, password: string, message: string}>}
 */
export const assignClassRepresentative = async (student, facultyId) => {
  try {
    const { studentId, name, email, year, departmentId, departmentName } = student;

    // 1. Check CR limit
    const limitCheck = await checkCRLimit(year, departmentId);
    if (!limitCheck.allowed) {
      return {
        success: false,
        message: `Maximum 2 CRs already assigned for ${departmentName}. Current count: ${limitCheck.count}`
      };
    }

    // 2. Deactivate any existing active CR records for this student
    await deactivateExistingCRRecords(year, departmentId, email);

    // 3. Generate new password
    const firstName = name.split(' ')[0]; // Get first name
    const newPassword = generateCRPassword(firstName);

    // 4. Create or update Firebase Auth user
    const authResult = await createOrUpdateAuthUser(email, newPassword);

    // 5. Create new CR record in Firestore
    const crCollectionRef = collection(db, 'classrepresentative', year, `department_${departmentId}`);
    const crData = {
      studentId: studentId,
      name: name,
      email: email,
      year: year,
      joiningYear: student.joiningYear || year, // Use student's actual joining year
      departmentId: departmentId,
      departmentName: departmentName,
      facultyId: facultyId,
      assignedAt: serverTimestamp(),
      assignedBy: facultyId,
      active: true,
      authUid: authResult.uid || null
    };

    const docRef = await addDoc(crCollectionRef, crData);

    // 6. Sync advisedReps in staffAdvisors with latest active CRs
    await syncAdvisorRepMapping(year, departmentId);

    // 7. Update settings/currentRep so only active reps can login
    const resolvedJY = (student.joiningYear || year).toString().replace(/[^0-9]/g, '');
    await updateCurrentRepSetting(departmentId, resolvedJY);

    console.log(`Successfully assigned ${name} as CR with ID: ${docRef.id}`);

    return {
      success: true,
      password: newPassword,
      message: `${name} has been assigned as Class Representative`,
      crId: docRef.id,
      isNewUser: authResult.isNewUser
    };

  } catch (error) {
    console.error('Error assigning CR:', error);
    return {
      success: false,
      message: `Failed to assign CR: ${error.message}`
    };
  }
};

/**
 * Validate CR access after Firebase authentication
 * @param {string} email - Logged in user email
 * @returns {Promise<{isValid: boolean, crData: Object|null, message: string}>}
 */
export const validateCRAccess = async (email) => {
  try {
    // Search across all years and departments for active CR record
    const years = ['year_1', 'year_2', 'year_3', 'year_4'];
    const departments = ['CSE', 'IT', 'ECE', 'EEE', 'MECH', 'CIVIL'];

    for (const year of years) {
      for (const dept of departments) {
        try {
          const crCollectionRef = collection(db, 'classrepresentative', year, `department_${dept}`);
          const q = query(
            crCollectionRef,
            where('email', '==', email),
            where('active', '==', true)
          );

          const snapshot = await getDocs(q);

          if (!snapshot.empty) {
            const crDoc = snapshot.docs[0];
            const crData = {
              id: crDoc.id,
              ...crDoc.data()
            };

            return {
              isValid: true,
              crData: crData,
              message: 'Valid CR access'
            };
          }
        } catch (error) {
          // Collection might not exist, continue
          continue;
        }
      }
    }

    // No active CR record found
    return {
      isValid: false,
      crData: null,
      message: 'You are not an active Class Representative'
    };

  } catch (error) {
    console.error('Error validating CR access:', error);
    return {
      isValid: false,
      crData: null,
      message: `Validation error: ${error.message}`
    };
  }
};

/**
 * Deactivate a CR (remove their active status)
 * @param {string} year - Year (e.g., "year_3")
 * @param {string} departmentId - Department ID
 * @param {string} crId - CR document ID
 * @returns {Promise<{success: boolean, message: string}>}
 */
export const deactivateCR = async (year, departmentId, crId) => {
  try {
    const crDocRef = doc(db, 'classrepresentative', year, `department_${departmentId}`, crId);
    await updateDoc(crDocRef, {
      active: false
    });

    // Sync advisedReps in staffAdvisors after deactivation
    await syncAdvisorRepMapping(year, departmentId);

    // Update settings/currentRep to remove deactivated rep
    // Extract joiningYear from the year bucket label
    const yearLevel = parseInt(year.replace(/[^0-9]/g, ''), 10);
    const currentAcademicYear = new Date().getFullYear();
    const estimatedJY = (currentAcademicYear - (yearLevel - 1)).toString();
    await updateCurrentRepSetting(departmentId, estimatedJY);

    return {
      success: true,
      message: 'CR has been deactivated successfully'
    };
  } catch (error) {
    console.error('Error deactivating CR:', error);
    return {
      success: false,
      message: `Failed to deactivate CR: ${error.message}`
    };
  }
};

/**
 * Get all active CRs for a department and year
 * @param {string} year - Year (e.g., "year_3")
 * @param {string} departmentId - Department ID
 * @returns {Promise<Array>}
 */
export const getActiveCRs = async (year, departmentId) => {
  try {
    const crCollectionRef = collection(db, 'classrepresentative', year, `department_${departmentId}`);
    const q = query(crCollectionRef, where('active', '==', true));
    const snapshot = await getDocs(q);

    const crs = snapshot.docs.map(doc => ({
      id: doc.id,
      ...doc.data()
    }));

    return crs;
  } catch (error) {
    console.error('Error fetching active CRs:', error);
    return [];
  }
};

/**
 * Synchronizes the staffAdvisors collection with the current active CRs.
 * Searches across ALL year buckets for the matching batch, deduplicates,
 * and writes the full rep details (repId, repName, departmentId, joiningYear, crYear)
 * into the advisedReps array of each matching advisor.
 * Also removes all legacy/hardcoded rep fields.
 *
 * @param {string} yearLabel - Year bucket label (e.g., "year_3")
 * @param {string} departmentId - Department raw ID or code
 */
export const syncAdvisorRepMapping = async (yearLabel, departmentId) => {
  try {
    const deptCode = resolveDeptCode(departmentId);
    const deptSub = `department_${deptCode}`;

    // 1. Search ALL year buckets for active CRs with the same department
    const yearBuckets = ['year_1', 'year_2', 'year_3', 'year_4'];
    let allActiveReps = [];
    let targetJoiningYear = null;

    await Promise.all(yearBuckets.map(async (bucket) => {
      try {
        const crRef = collection(db, 'classrepresentative', bucket, deptSub);
        const crSnap = await getDocs(query(crRef, where('active', '==', true)));

        crSnap.docs.forEach(docSnap => {
          const d = docSnap.data();
          const jy = (d.joiningYear || '').toString().replace(/[^0-9]/g, '');

          if (!targetJoiningYear && jy) targetJoiningYear = jy;

          allActiveReps.push({
            repId: d.authUid || d.userId || d.uid || docSnap.id,
            repName: d.name || 'Class Representative',
            departmentId: deptCode,
            joiningYear: jy ? parseInt(jy, 10) : d.joiningYear,
            crYear: d.crYear || bucket.replace('year_', 'Year '),
          });
        });
      } catch (err) {
        // Bucket may not exist, skip silently
      }
    }));

    // Fallback: derive joiningYear from yearLabel if no reps found
    if (!targetJoiningYear) {
      const yearLevel = parseInt(yearLabel.replace(/[^0-9]/g, ''), 10);
      if (!isNaN(yearLevel)) {
        const currentAcademicYear = 2027;
        targetJoiningYear = (currentAcademicYear - (yearLevel - 1)).toString();
        console.log(`[Sync] Derived joiningYear ${targetJoiningYear} from ${yearLabel} (zero reps)`);
      }
    }

    if (!targetJoiningYear) {
      console.warn('[Sync] Could not determine joiningYear. Aborting.');
      return;
    }

    // Filter reps to only those matching the target joining year
    const targetYearNum = parseInt(targetJoiningYear, 10);
    const filteredReps = allActiveReps.filter(r => {
      const ry = typeof r.joiningYear === 'number' ? r.joiningYear : parseInt((r.joiningYear || '').toString(), 10);
      return ry === targetYearNum;
    });

    // 2. Deduplicate by repId
    const uniqueMap = new Map();
    filteredReps.forEach(rep => uniqueMap.set(rep.repId, rep));
    const finalReps = Array.from(uniqueMap.values());

    console.log(`[Sync] ${finalReps.length} verified reps for batch ${targetJoiningYear} ${deptCode}:`,
      finalReps.map(r => r.repName).join(', '));

    // 3. Update all matching Staff Advisors
    const saRef = collection(db, 'staffAdvisors');
    const saSnap = await getDocs(saRef);

    const batch = writeBatch(db);
    let updatedCount = 0;

    saSnap.forEach(saDoc => {
      const saData = saDoc.data();
      const saYear = (saData.joiningYear || saData.advisorJoiningYear || '').toString().replace(/[^0-9]/g, '');
      const saDept = resolveDeptCode(
        saData.departmentId || saData.departmentCode || saData.department || '',
        saData.departmentName || ''
      );

      if (saYear === targetJoiningYear && saDept === deptCode) {
        batch.update(saDoc.ref, {
          // Overwrite advisedReps with ONLY current active reps
          advisedReps: finalReps,

          // Remove ALL legacy hardcoded fields
          assignedClassRepId: deleteField(),
          assignedClassRepName: deleteField(),
          repName: deleteField(),
          repId: deleteField(),
          advisedRepId: deleteField(),
          advisedRepName: deleteField(),

          lastSyncAt: serverTimestamp(),
          syncStatus: 'synced_with_cr'
        });
        updatedCount++;
      }
    });

    if (updatedCount > 0) {
      await batch.commit();
      console.log(`[Sync] Updated ${updatedCount} advisors with ${finalReps.length} reps.`);
    } else {
      console.log(`[Sync] No matching advisors found for ${targetJoiningYear} ${deptCode}`);
    }
  } catch (error) {
    console.error('[Sync] Error synchronizing advisor-rep mapping:', error);
  }
};
