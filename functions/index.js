const functions = require('firebase-functions');
const admin = require('firebase-admin');

admin.initializeApp();

const db = admin.firestore();

/**
 * Standardizes department codes (ported from frontend todoHelpers.js)
 */
const DEPT_MAP = {
    'IT': 'IT',
    'INFORMATION TECHNOLOGY': 'IT',
    'INFORMATION TECH': 'IT',
    'CSE': 'CSE',
    'COMPUTER SCIENCE': 'CSE',
    'COMPUTER SCIENCE AND ENGINEERING': 'CSE',
    'CS': 'CSE',
    'ECE': 'ECE',
    'ELECTRONICS AND COMMUNICATION': 'ECE',
    'ELECTRONICS & COMMUNICATION': 'ECE',
    'EEE': 'EEE',
    'ELECTRICAL AND ELECTRONICS': 'EEE',
    'ELECTRICAL & ELECTRONICS': 'EEE',
    'MECH': 'MECH',
    'MECHANICAL': 'MECH',
    'MECHANICAL ENGINEERING': 'MECH',
    'CIVIL': 'CIVIL',
    'CIVIL ENGINEERING': 'CIVIL',
    'AIDS': 'AIDS',
    'AI & DS': 'AIDS',
    'ARTIFICIAL INTELLIGENCE': 'AIDS'
};

const resolveDeptCode = (departmentId, departmentName = '') => {
    const normalize = (str) => (str || '').toString().toUpperCase().trim();
    const normId = normalize(departmentId);
    if (DEPT_MAP[normId]) return DEPT_MAP[normId];

    for (const code of Object.values(DEPT_MAP)) {
        if (normId === code || normId.includes(`_${code}`)) return code;
    }

    const normName = normalize(departmentName);
    if (DEPT_MAP[normName]) return DEPT_MAP[normName];

    for (const [key, value] of Object.entries(DEPT_MAP)) {
        if (normName.includes(key)) return value;
    }

    return departmentId || 'UNKNOWN';
};

/**
 * Triggered on any change to the classrepresentative collection.
 * Automatically syncs the staffAdvisors collection with active reps.
 */
exports.syncClassRepToAdvisors = functions.region('asia-south1').firestore
    .document('classrepresentative/{yearBucket}/{deptSubCollection}/{repId}')
    .onWrite(async (change, context) => {
        const { yearBucket, deptSubCollection } = context.params;

        // Get data from the document (either before or after the change)
        const data = change.after.exists ? change.after.data() : change.before.data();

        if (!data) {
            console.log('No data found for document change');
            return null;
        }

        const departmentId = data.departmentId;
        const joiningYear = (data.joiningYear || '').toString().replace(/[^0-9]/g, '');

        if (!departmentId || !joiningYear) {
            console.warn(`[Sync] Missing essential data for sync. Dept: ${departmentId}, Year: ${joiningYear}`);
            return null;
        }

        const targetYearNum = parseInt(joiningYear, 10);
        const targetDeptCode = resolveDeptCode(departmentId, data.departmentName || '');
        const targetDeptSub = `department_${targetDeptCode}`;

        console.log(`[Sync] Triggered by ${context.params.repId}. Batch: ${joiningYear}, Dept: ${targetDeptCode}`);

        // 1. Fetch all active CRs for this specific batch across all year buckets
        const yearBuckets = ['year_1', 'year_2', 'year_3', 'year_4'];
        let activeRepsList = [];

        await Promise.all(yearBuckets.map(async (bucket) => {
            try {
                // We search in the standardized subcollection for this department
                const crRefs = db.collection('classrepresentative').doc(bucket).collection(targetDeptSub);
                const snapshot = await crRefs.where('active', '==', true).where('joiningYear', '==', targetYearNum).get();

                snapshot.forEach(doc => {
                    const d = doc.data();
                    activeRepsList.push({
                        repId: d.authUid || d.userId || d.uid || doc.id,
                        repName: d.name || 'Class Representative',
                        departmentId: targetDeptCode,
                        joiningYear: targetYearNum,
                        crYear: d.crYear || bucket.replace('year_', 'Year ')
                    });
                });
            } catch (err) {
                console.warn(`[Sync] Error querying bucket ${bucket}:`, err.message);
            }
        }));

        // Deduplicate by repId
        const uniqueRepsMap = new Map();
        activeRepsList.forEach(rep => uniqueRepsMap.set(rep.repId, rep));
        const finalReps = Array.from(uniqueRepsMap.values());

        console.log(`[Sync] Found ${finalReps.length} verified active reps:`, finalReps.map(r => r.repName).join(', '));

        // 2. Update matching Staff Advisors
        const saSnap = await db.collection('staffAdvisors').get();
        const batch = db.batch();
        let updatedCount = 0;

        saSnap.forEach(saDoc => {
            const saData = saDoc.data();
            const saYear = (saData.joiningYear || saData.advisorJoiningYear || '').toString().replace(/[^0-9]/g, '');
            const saDept = resolveDeptCode(saData.departmentId || saData.departmentCode || saData.department || '', saData.departmentName || '');

            if (saYear === joiningYear && saDept === targetDeptCode) {
                batch.update(saDoc.ref, {
                    advisedReps: finalReps,
                    // Mandatory cleanup of ALL hardcoded/legacy fields
                    assignedClassRepId: admin.firestore.FieldValue.delete(),
                    assignedClassRepName: admin.firestore.FieldValue.delete(),
                    repName: admin.firestore.FieldValue.delete(),
                    repId: admin.firestore.FieldValue.delete(),
                    advisedRepId: admin.firestore.FieldValue.delete(),
                    advisedRepName: admin.firestore.FieldValue.delete(),

                    lastSyncAt: admin.firestore.FieldValue.serverTimestamp(),
                    syncStatus: 'synced_with_cr_v2'
                });
                updatedCount++;
            }
        });

        if (updatedCount > 0) {
            await batch.commit();
            console.log(`[Sync] Successfully updated ${updatedCount} advisors. Array now synced with: ${finalReps.length} reps.`);
        } else {
            console.log(`[Sync] No matching advisors found for ${joiningYear} ${targetDeptCode}`);
        }

        return null;
    });
