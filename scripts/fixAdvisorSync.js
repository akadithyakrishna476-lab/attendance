/**
 * One-time script to fix existing stale data in staffAdvisors.
 * 
 * Run this from the project root:
 *   node scripts/fixAdvisorSync.js
 * 
 * It reads ALL classrepresentative data, finds active reps,
 * and overwrites advisedReps in all matching staffAdvisors documents.
 */

const { initializeApp, cert } = require('firebase-admin/app');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');

// Initialize with your project (uses default credentials or service account)
// Option 1: If you have GOOGLE_APPLICATION_CREDENTIALS env var set, this works directly
// Option 2: Download service account key from Firebase Console > Project Settings > Service Accounts
initializeApp({ projectId: 'classconnect-965ab' });
const db = getFirestore();

const DEPT_MAP = {
    'CSE': 'CSE', 'IT': 'IT', 'ECE': 'ECE', 'EEE': 'EEE',
    'MECH': 'MECH', 'CIVIL': 'CIVIL', 'AIDS': 'AIDS', 'AIML': 'AIML',
    'cse': 'CSE', 'it': 'IT', 'ece': 'ECE', 'eee': 'EEE',
    'mech': 'MECH', 'civil': 'CIVIL',
    'INFORMATION TECHNOLOGY': 'IT',
    'COMPUTER SCIENCE': 'CSE',
    'COMPUTER SCIENCE AND ENGINEERING': 'CSE',
};

function resolveDeptCode(raw) {
    if (!raw) return '';
    const upper = raw.toUpperCase().trim();
    return DEPT_MAP[upper] || DEPT_MAP[raw] || upper;
}

async function main() {
    console.log('=== Staff Advisor Sync Fix ===\n');

    // 1. Collect ALL active reps grouped by (joiningYear, deptCode)
    const yearBuckets = ['year_1', 'year_2', 'year_3', 'year_4'];
    const departments = ['CSE', 'IT', 'ECE', 'EEE', 'MECH', 'CIVIL', 'AIDS', 'AIML'];

    // Map of "joiningYear_deptCode" -> [rep objects]
    const repsByBatch = {};

    for (const bucket of yearBuckets) {
        for (const dept of departments) {
            const subCol = `department_${dept}`;
            try {
                const snap = await db.collection('classrepresentative').doc(bucket).collection(subCol)
                    .where('active', '==', true).get();

                snap.forEach(docSnap => {
                    const d = docSnap.data();
                    const jy = (d.joiningYear || '').toString().replace(/[^0-9]/g, '');
                    const deptCode = resolveDeptCode(d.departmentId || dept);

                    if (!jy) return;

                    const key = `${jy}_${deptCode}`;
                    if (!repsByBatch[key]) repsByBatch[key] = [];

                    const rep = {
                        repId: d.authUid || d.userId || d.uid || docSnap.id,
                        repName: d.name || 'Class Representative',
                        departmentId: deptCode,
                        joiningYear: parseInt(jy, 10),
                        crYear: d.crYear || bucket.replace('year_', 'Year '),
                    };

                    // Deduplicate
                    if (!repsByBatch[key].find(r => r.repId === rep.repId)) {
                        repsByBatch[key].push(rep);
                    }
                });
            } catch (e) {
                // collection doesn't exist, skip
            }
        }
    }

    console.log('Active reps by batch:');
    for (const [key, reps] of Object.entries(repsByBatch)) {
        console.log(`  ${key}: ${reps.map(r => r.repName).join(', ')}`);
    }
    console.log('');

    // 2. Update all staffAdvisors
    const saSnap = await db.collection('staffAdvisors').get();
    let updatedCount = 0;

    const batch = db.batch();

    saSnap.forEach(saDoc => {
        const saData = saDoc.data();
        const saYear = (saData.joiningYear || saData.advisorJoiningYear || '').toString().replace(/[^0-9]/g, '');
        const saDept = resolveDeptCode(saData.departmentId || saData.departmentCode || saData.department || '');

        if (!saYear || !saDept) {
            console.log(`  SKIP ${saDoc.id}: missing year(${saYear}) or dept(${saDept})`);
            return;
        }

        const key = `${saYear}_${saDept}`;
        const reps = repsByBatch[key] || [];

        console.log(`  Updating ${saDoc.id} (${saYear} ${saDept}) -> ${reps.length} reps: ${reps.map(r => r.repName).join(', ') || '(none)'}`);

        batch.update(saDoc.ref, {
            advisedReps: reps,
            // Remove legacy fields
            assignedClassRepId: FieldValue.delete(),
            assignedClassRepName: FieldValue.delete(),
            repName: FieldValue.delete(),
            repId: FieldValue.delete(),
            advisedRepId: FieldValue.delete(),
            advisedRepName: FieldValue.delete(),
            lastSyncAt: FieldValue.serverTimestamp(),
            syncStatus: 'synced_fix_script',
        });
        updatedCount++;
    });

    if (updatedCount > 0) {
        await batch.commit();
        console.log(`\n✅ Successfully updated ${updatedCount} advisor document(s).`);
    } else {
        console.log('\n⚠️ No advisor documents found to update.');
    }

    console.log('\n=== Done ===');
}

main().catch(err => {
    console.error('❌ Error:', err);
    process.exit(1);
});
