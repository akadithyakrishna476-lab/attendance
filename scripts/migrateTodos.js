/**
 * Migration Script: Migrate todos from flat collection to hierarchical structure
 * 
 * This script migrates existing todos from the 'todos' collection to the new hierarchical structure:
 * todo/{department}/{year}/{todoId}
 * 
 * Usage:
 * node scripts/migrateTodos.js [--dry-run] [--delete-old]
 * 
 * Options:
 * --dry-run: Preview migration without making changes
 * --delete-old: Delete old todos collection after successful migration
 */

const admin = require('firebase-admin');
const serviceAccount = require('../serviceAccountKey.json'); // You'll need to add this

// Initialize Firebase Admin
admin.initializeApp({
    credential: admin.credential.cert(serviceAccount)
});

const db = admin.firestore();

// Helper function to resolve department code
function resolveDeptCode(raw) {
    if (!raw) return 'UNKNOWN';
    const s = raw.toString().toUpperCase().trim();
    if (s.includes('INFORMATION TECHNOLOGY') || s === 'IT') return 'IT';
    if (s.includes('COMPUTER SCIENCE') || s === 'CSE' || s === 'CS') return 'CSE';
    if (s.includes('ELECTRONICS') || s === 'ECE') return 'ECE';
    if (s.includes('MECHANICAL') || s === 'MECH') return 'MECH';
    if (s.includes('CIVIL')) return 'CIVIL';
    if (s.includes('ELECTRICAL') || s === 'EEE') return 'EEE';
    if (s.includes('ARTIFICIAL INTELLIGENCE') || s === 'AIDS' || s === 'AI') return 'AIDS';
    return s;
}

// Build hierarchical collection path
function buildTodoPath(department, joiningYear) {
    if (!department || !joiningYear) {
        console.warn('Missing department or joiningYear', { department, joiningYear });
        return null;
    }

    const deptCode = resolveDeptCode(department);
    const year = joiningYear.toString().trim();

    return `todo/${deptCode}/${year}`;
}

// Main migration function
async function migrateTodos(dryRun = false, deleteOld = false) {
    console.log('='.repeat(60));
    console.log('TODO MIGRATION SCRIPT');
    console.log('='.repeat(60));
    console.log(`Mode: ${dryRun ? 'DRY RUN (no changes will be made)' : 'LIVE MIGRATION'}`);
    console.log(`Delete old collection: ${deleteOld ? 'YES' : 'NO'}`);
    console.log('='.repeat(60));
    console.log('');

    try {
        // Step 1: Fetch all todos from old collection
        console.log('[1/5] Fetching todos from old collection...');
        const todosSnapshot = await db.collection('todos').get();
        console.log(`Found ${todosSnapshot.size} todos to migrate`);
        console.log('');

        if (todosSnapshot.empty) {
            console.log('No todos to migrate. Exiting.');
            return;
        }

        // Step 2: Group todos by path
        console.log('[2/5] Grouping todos by department and year...');
        const todosByPath = {};
        const errors = [];

        for (const doc of todosSnapshot.docs) {
            const data = doc.data();
            const dept = data.assignedDept || data.department;
            const year = data.assignedYear || data.joiningYear;

            if (!dept || !year) {
                errors.push({
                    id: doc.id,
                    reason: 'Missing department or year',
                    data: { dept, year }
                });
                continue;
            }

            const todoPath = buildTodoPath(dept, year);
            if (!todoPath) {
                errors.push({
                    id: doc.id,
                    reason: 'Failed to build todo path',
                    data: { dept, year }
                });
                continue;
            }

            if (!todosByPath[todoPath]) {
                todosByPath[todoPath] = [];
            }

            todosByPath[todoPath].push({
                id: doc.id,
                data: data
            });
        }

        console.log(`Grouped into ${Object.keys(todosByPath).length} paths`);
        if (errors.length > 0) {
            console.warn(`⚠️  ${errors.length} todos could not be grouped:`);
            errors.forEach(err => {
                console.warn(`  - ${err.id}: ${err.reason}`, err.data);
            });
        }
        console.log('');

        // Step 3: Fetch advisor data for staffAdvisors array
        console.log('[3/5] Fetching advisor data...');
        const advisorCache = {};

        for (const [todoPath, todos] of Object.entries(todosByPath)) {
            for (const todo of todos) {
                const advisorId = todo.data.advisorId || todo.data.createdBy;
                if (advisorId && !advisorCache[advisorId]) {
                    try {
                        const facultyDoc = await db.collection('faculty').doc(advisorId).get();
                        if (facultyDoc.exists()) {
                            advisorCache[advisorId] = {
                                facultyId: advisorId,
                                facultyName: facultyDoc.data().name || facultyDoc.data().facultyName || 'Staff Advisor'
                            };
                        }
                    } catch (err) {
                        console.warn(`Failed to fetch advisor ${advisorId}:`, err.message);
                    }
                }
            }
        }
        console.log(`Cached ${Object.keys(advisorCache).length} advisor records`);
        console.log('');

        // Step 4: Migrate todos to new hierarchical structure
        console.log('[4/5] Migrating todos to hierarchical structure...');
        let successCount = 0;
        let failCount = 0;

        for (const [todoPath, todos] of Object.entries(todosByPath)) {
            console.log(`\n  Migrating to ${todoPath} (${todos.length} todos)...`);

            for (const todo of todos) {
                try {
                    const advisorId = todo.data.advisorId || todo.data.createdBy;
                    const advisor = advisorCache[advisorId] || {
                        facultyId: advisorId,
                        facultyName: 'Staff Advisor'
                    };

                    // Transform old structure to new structure
                    const newData = {
                        title: todo.data.title,
                        subTasks: todo.data.subTasks || [],
                        status: todo.data.status || 'pending',
                        department: resolveDeptCode(todo.data.assignedDept || todo.data.department),
                        joiningYear: (todo.data.assignedYear || todo.data.joiningYear).toString(),
                        createdByFacultyId: advisorId,
                        createdByFacultyName: advisor.facultyName,
                        staffAdvisors: [advisor],
                        createdAt: todo.data.createdAt || admin.firestore.FieldValue.serverTimestamp(),
                        updatedAt: todo.data.updatedAt || admin.firestore.FieldValue.serverTimestamp()
                    };

                    if (!dryRun) {
                        // Use hierarchical path: todo/{dept}/{year}/{todoId}
                        const [main, dept, year] = todoPath.split('/');
                        await db.collection(main).doc(dept).collection(year).doc(todo.id).set(newData);
                    }

                    successCount++;
                    console.log(`    ✓ Migrated: ${todo.id}`);
                } catch (err) {
                    failCount++;
                    console.error(`    ✗ Failed: ${todo.id}`, err.message);
                }
            }
        }

        console.log('');
        console.log(`Migration complete: ${successCount} succeeded, ${failCount} failed`);
        console.log('');

        // Step 5: Delete old collection (if requested)
        if (deleteOld && !dryRun && failCount === 0) {
            console.log('[5/5] Deleting old todos collection...');
            const batch = db.batch();
            todosSnapshot.docs.forEach(doc => {
                batch.delete(doc.ref);
            });
            await batch.commit();
            console.log('✓ Old collection deleted');
        } else if (deleteOld && failCount > 0) {
            console.warn('⚠️  Skipping deletion due to migration failures');
        } else {
            console.log('[5/5] Skipping deletion (not requested or dry run)');
        }

        console.log('');
        console.log('='.repeat(60));
        console.log('MIGRATION SUMMARY');
        console.log('='.repeat(60));
        console.log(`Total todos: ${todosSnapshot.size}`);
        console.log(`Successfully migrated: ${successCount}`);
        console.log(`Failed: ${failCount}`);
        console.log(`Errors: ${errors.length}`);
        console.log(`Paths created: ${Object.keys(todosByPath).length}`);
        console.log('='.repeat(60));

    } catch (error) {
        console.error('FATAL ERROR during migration:', error);
        process.exit(1);
    }
}

// Parse command line arguments
const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const deleteOld = args.includes('--delete-old');

// Run migration
migrateTodos(dryRun, deleteOld)
    .then(() => {
        console.log('\n✓ Migration script completed successfully');
        process.exit(0);
    })
    .catch((error) => {
        console.error('\n✗ Migration script failed:', error);
        process.exit(1);
    });
