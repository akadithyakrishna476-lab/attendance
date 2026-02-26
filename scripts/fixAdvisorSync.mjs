/**
 * One-time fix script to sync stale advisedReps data in staffAdvisors.
 * Uses the Firebase client SDK (same config as the app).
 *
 * Run:  node --experimental-modules scripts/fixAdvisorSync.mjs
 */

import { initializeApp } from 'firebase/app';
import {
    collection,
    deleteField,
    getDocs,
    getFirestore,
    query,
    serverTimestamp,
    where,
    writeBatch
} from 'firebase/firestore';

const firebaseConfig = {
    apiKey: "AIzaSyCKoNwrLYHw0rF2CaTVfWRXmI3eE3jsIGk",
    authDomain: "classconnect-965ab.firebaseapp.com",
    projectId: "classconnect-965ab",
    storageBucket: "classconnect-965ab.firebasestorage.app",
    messagingSenderId: "574222108184",
    appId: "1:574222108184:web:980248228ea3f08f77a56d",
};

const app = initializeApp(firebaseConfig);
const db = getFirestore(app);

const DEPT_MAP = {
    'CSE': 'CSE', 'IT': 'IT', 'ECE': 'ECE', 'EEE': 'EEE',
    'MECH': 'MECH', 'CIVIL': 'CIVIL', 'AIDS': 'AIDS', 'AIML': 'AIML',
    'INFORMATION TECHNOLOGY': 'IT',
    'COMPUTER SCIENCE': 'CSE',
    'COMPUTER SCIENCE AND ENGINEERING': 'CSE',
};

function resolveDeptCode(raw) {
    if (!raw) return '';
    const upper = raw.toUpperCase().trim();
    return DEPT_MAP[upper] || upper;
}

async function main() {
    console.log('=== Staff Advisor Sync Fix ===\n');

    const yearBuckets = ['year_1', 'year_2', 'year_3', 'year_4'];
    const departments = ['CSE', 'IT', 'ECE', 'EEE', 'MECH', 'CIVIL', 'AIDS', 'AIML'];

    // 1. Collect all active reps grouped by batch key
    const repsByBatch = {};

    for (const bucket of yearBuckets) {
        for (const dept of departments) {
            try {
                const subCol = `department_${dept}`;
                const crRef = collection(db, 'classrepresentative', bucket, subCol);
                const snap = await getDocs(query(crRef, where('active', '==', true)));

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
                // subcollection doesn't exist, skip
            }
        }
    }

    console.log('Active reps by batch:');
    for (const [key, reps] of Object.entries(repsByBatch)) {
        console.log(`  ${key}: ${reps.map(r => r.repName).join(', ')}`);
    }
    console.log('');

    // 2. Update all staffAdvisors
    const saSnap = await getDocs(collection(db, 'staffAdvisors'));
    const batch = writeBatch(db);
    let updatedCount = 0;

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
            assignedClassRepId: deleteField(),
            assignedClassRepName: deleteField(),
            repName: deleteField(),
            repId: deleteField(),
            advisedRepId: deleteField(),
            advisedRepName: deleteField(),
            lastSyncAt: serverTimestamp(),
            syncStatus: 'synced_fix_script',
        });
        updatedCount++;
    });

    if (updatedCount > 0) {
        await batch.commit();
        console.log(`\n✅ Successfully updated ${updatedCount} advisor document(s).`);
    } else {
        console.log('\n⚠️  No advisor documents found to update.');
    }

    console.log('\n=== Done ===');
    process.exit(0);
}

main().catch(err => {
    console.error('❌ Error:', err);
    process.exit(1);
});
