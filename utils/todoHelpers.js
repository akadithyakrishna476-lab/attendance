import { collection, doc, getDocs, query, where } from 'firebase/firestore';
import { db } from '../firebase/firebaseConfig';

/**
 * Resolves department code to standardized short form
 * @param {string} raw - Raw department identifier
 * @returns {string} Standardized department code
 */
// Helper to normalize strings for comparison
const normalizeStr = (str) => (str || '').toString().toUpperCase().trim();

// Map of standard department names/codes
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

export const resolveDeptCode = (departmentId, departmentName = '') => {
    // 1. Try resolving from ID first
    const normId = normalizeStr(departmentId);

    // Check exact matches or map keys
    if (DEPT_MAP[normId]) return DEPT_MAP[normId];

    // Check if ID contains standard code (e.g. "DEPARTMENT_IT")
    for (const code of Object.values(DEPT_MAP)) {
        if (normId === code || normId.includes(`_${code}`) || normId === code) return code;
    }

    // 2. If ID resolution failed (e.g. UUID), try resolving from Name
    const normName = normalizeStr(departmentName);

    if (DEPT_MAP[normName]) return DEPT_MAP[normName];

    // Fuzzy match name
    for (const [key, value] of Object.entries(DEPT_MAP)) {
        if (normName.includes(key)) return value;
    }

    // 3. Fallback: Return ID if it exists and looks like a code (short). 
    // If it's a UUID (long), we prefer to return it as is if we couldn't resolve name.
    return departmentId || 'UNKNOWN';
};

/**
 * Builds todo collection path based on department and joining year
 * Returns hierarchical path: todo/{dept}/{year}
 * @param {string} department - Department code (e.g., 'IT', 'CSE')
 * @param {string|number} joiningYear - Joining year (e.g., '2024', 2024)
 * @returns {string} Collection path (e.g., 'todo/IT/2024')
 */
export const buildTodoCollectionPath = (department, joiningYear) => {
    if (!department || !joiningYear) {
        console.warn('[TodoHelpers] Missing department or joiningYear', { department, joiningYear });
        return null;
    }

    const deptCode = resolveDeptCode(department);
    const year = joiningYear.toString().trim();

    return `todo/${deptCode}/${year}`;
};

/**
 * Validates if faculty has Staff Advisor access
 * @param {Object} facultyData - Faculty data from Firestore
 * @returns {boolean} True if faculty is a Staff Advisor
 */
export const validateStaffAdvisorAccess = (facultyData) => {
    if (!facultyData) return false;
    return !!facultyData.isStaffAdvisor;
};

/**
 * Gets Firestore collection reference for todos using hierarchical structure
 * Path: todo/{dept}/{year}
 * @param {string} department - Department code
 * @param {string|number} joiningYear - Joining year
 * @returns {CollectionReference|null} Firestore collection reference or null
 */
export const getTodoCollectionRef = (department, joiningYear) => {
    const collectionPath = buildTodoCollectionPath(department, joiningYear);
    if (!collectionPath) return null;

    // Split path and build nested collection reference
    const [mainCollection, dept, year] = collectionPath.split('/');

    // Return collection reference: collection(db, 'todo', dept, year)
    return collection(db, mainCollection, dept, year);
};

/**
 * Gets document reference for a specific todo
 * Path: todo/{dept}/{year}/{todoId}
 * @param {string} department - Department code
 * @param {string|number} joiningYear - Joining year
 * @param {string} todoId - Todo document ID
 * @returns {DocumentReference|null} Firestore document reference or null
 */
export const getTodoDocRef = (department, joiningYear, todoId) => {
    const collectionPath = buildTodoCollectionPath(department, joiningYear);
    if (!collectionPath || !todoId) return null;

    const [mainCollection, dept, year] = collectionPath.split('/');

    // Return document reference: doc(db, mainCollection, dept, year, todoId)
    return doc(db, mainCollection, dept, year, todoId);
};

/**
 * Extracts staff advisors array from advisor data
 * @param {Object} advisorData - Staff advisor data
 * @param {string} facultyId - Faculty UID
 * @returns {Array} Array of staff advisor objects
 */
/**
 * Gets Firestore collection reference for dues using hierarchical structure
 * Path: dueList/{dept}/{year}
 * @param {string} department - Department code
 * @param {string|number} joiningYear - Joining year
 * @returns {CollectionReference|null} Firestore collection reference or null
 */
export const getDueListCollectionRef = (department, joiningYear) => {
    const deptCode = resolveDeptCode(department);
    const year = joiningYear?.toString().trim();
    if (!deptCode || !year) return null;

    return collection(db, 'dueList', deptCode, year);
};

/**
 * Gets document reference for a specific due
 * Path: dueList/{dept}/{year}/{dueId}
 * @param {string} department - Department code
 * @param {string|number} joiningYear - Joining year
 * @param {string} dueId - Due document ID
 * @returns {DocumentReference|null} Firestore document reference or null
 */
export const getDueListDocRef = (department, joiningYear, dueId) => {
    const deptCode = resolveDeptCode(department);
    const year = joiningYear?.toString().trim();
    if (!deptCode || !year || !dueId) return null;

    return doc(db, 'dueList', deptCode, year, dueId);
};

/**
 * Gets subcollection reference for students in a specific due
 * Path: dueList/{dept}/{year}/{dueId}/students
 * @param {string} department - Department code
 * @param {string|number} joiningYear - Joining year
 * @param {string} dueId - Due document ID
 * @returns {CollectionReference|null} Firestore collection reference or null
 */
export const getDueStudentsCollectionRef = (department, joiningYear, dueId) => {
    const deptCode = resolveDeptCode(department);
    const year = joiningYear?.toString().trim();
    if (!deptCode || !year || !dueId) return null;

    return collection(db, 'dueList', deptCode, year, dueId, 'students');
};

export const buildStaffAdvisorsArray = (advisorData, facultyId) => {
    const advisors = [];

    // Add current faculty
    advisors.push({
        facultyId: facultyId,
        facultyName: advisorData?.name || advisorData?.facultyName || 'Staff Advisor'
    });

    return advisors;
};

/**
 * Fetches all staff advisors for a specific batch
 * @param {string|number} joiningYear - Joining year
 * @param {string} department - Department identifier
 * @param {string} departmentName - Fallback department name
 * @returns {Promise<Array>} List of advisor objects {id, name}
 */
export const getBatchAdvisors = async (joiningYear, department, departmentName = '') => {
    if (!joiningYear || !department) return [];

    try {
        const targetYearStr = joiningYear.toString();
        const targetDeptCode = resolveDeptCode(department, departmentName);

        // Query staffAdvisors collection
        const saRef = collection(db, 'staffAdvisors');
        const q = query(saRef, where('isStaffAdvisor', '==', true));
        const snapshot = await getDocs(q);

        const advisors = snapshot.docs
            .map(doc => ({ id: doc.id, ...doc.data() }))
            .filter(d => {
                const dYear = (d.joiningYear || d.advisorJoiningYear)?.toString();
                const dDept = resolveDeptCode(
                    d.departmentId || d.departmentName || d.department || '',
                    d.departmentName || d.department || ''
                );
                return dYear === targetYearStr && dDept === targetDeptCode;
            })
            .map(m => ({
                id: m.id,
                name: m.advisorName || m.facultyName || m.name || 'Staff Advisor'
            }));

        return advisors;
    } catch (error) {
        console.error('[TodoHelpers] Error fetching batch advisors:', error);
        return [];
    }
};

/**
 * Validates if user can access specific todo collection
 * @param {Object} userData - User data (faculty or student)
 * @param {string} department - Target department
 * @param {string} joiningYear - Target joining year
 * @param {string} userRole - User role ('faculty' or 'rep')
 * @returns {boolean} True if user can access
 */
export const canAccessTodoCollection = (userData, department, joiningYear, userRole) => {
    if (!userData || !department || !joiningYear) return false;

    const userDept = resolveDeptCode(userData.departmentId || userData.department || userData.departmentCode);
    const targetDept = resolveDeptCode(department);
    const userYear = (userData.advisorJoiningYear || userData.joiningYear || '').toString();
    const targetYear = joiningYear.toString();

    // Faculty: Must be Staff Advisor with matching dept and year
    if (userRole === 'faculty') {
        return validateStaffAdvisorAccess(userData) &&
            userDept === targetDept &&
            userYear === targetYear;
    }

    // Student/Rep: Must have matching dept and year
    if (userRole === 'rep') {
        return userDept === targetDept && userYear === targetYear;
    }

    return false;
};
