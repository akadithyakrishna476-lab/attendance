import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import {
    addDoc,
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
    where
} from 'firebase/firestore';
import { useEffect, useState } from 'react';
import {
    ActivityIndicator,
    Alert,
    Modal,
    ScrollView,
    StyleSheet,
    Text,
    TextInput,
    TouchableOpacity,
    View
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { auth, db } from '../firebase/firebaseConfig';

const resolveDeptCode = (raw) => {
    if (!raw) return 'UNKNOWN';
    const s = raw.toString().toUpperCase().trim();
    if (s.includes('INFORMATION TECHNOLOGY') || s === 'IT') return 'IT';
    if (s.includes('COMPUTER SCIENCE') || s === 'CSE' || s === 'CS') return 'CSE';
    if (s.includes('ELECTRONICS') || s === 'ECE') return 'ECE';
    if (s.includes('MECHANICAL') || s === 'MECH') return 'MECH';
    if (s.includes('CIVIL')) return 'CIVIL';
    if (s.includes('ELECTRICAL') || s === 'EEE') return 'EEE';
    return s;
};

/**
 * Convert joining year (e.g., 2023) to year document ID (e.g., "year3")
 * Current academic year is 2025
 * Year 1 (2025) -> year1
 * Year 2 (2024) -> year2
 * Year 3 (2023) -> year3
 * Year 4 (2022) -> year4
 */
const convertJoiningYearToYearId = (joiningYear) => {
    const currentYear = 2025;
    const diff = currentYear - parseInt(joiningYear, 10);
    const yearLevel = diff + 1;
    return `year${yearLevel}`;
};

const DueListScreen = () => {
    const router = useRouter();
    const [loading, setLoading] = useState(true);
    const [userRole, setUserRole] = useState(null); // 'faculty' | 'rep'
    const [userData, setUserData] = useState(null);
    const [advisorJoiningYear, setAdvisorJoiningYear] = useState(null);
    const [advisorDept, setAdvisorDept] = useState(null);

    // Due Data
    const [dues, setDues] = useState([]);
    const [students, setStudents] = useState([]);
    const [expandedDueId, setExpandedDueId] = useState(null);
    const [showAddModal, setShowAddModal] = useState(false);

    // New Due Form
    const [newDueFor, setNewDueFor] = useState('');
    const [newDueAmount, setNewDueAmount] = useState('');

    useEffect(() => {
        loadUserStatus();
    }, []);

    const loadUserStatus = async () => {
        try {
            const user = auth.currentUser;
            if (!user) {
                setLoading(false);
                return;
            }

            const facultyRef = doc(db, 'faculty', user.uid);
            const facultySnap = await getDoc(facultyRef);

            if (facultySnap.exists()) {
                const data = facultySnap.data();
                setUserData(data);
                if (data.isStaffAdvisor) {
                    setUserRole('faculty');
                    const advisorId = user.uid;
                    const facultyId = user.uid; // Staff Advisor's facultyId is their UID

                    // CORRECT FLOW: Find Class Rep whose facultyId matches this advisor's facultyId
                    try {
                        console.log('[DueList] ðŸ” Step 1: Looking for Class Rep with facultyId =', facultyId);
                        
                        // We need to search across all years and departments
                        // Let's try the common years first
                        const years = ['year1', 'year2', 'year3', 'year4'];
                        const departments = ['CSE', 'IT', 'ECE', 'EEE', 'MECH', 'CIVIL'];
                        
                        let foundCRData = null;
                        
                        for (const year of years) {
                            for (const dept of departments) {
                                try {
                                    const crRef = collection(db, 'classrepresentative', year, `department_${dept}`);
                                    const q = query(crRef, where('facultyId', '==', facultyId));
                                    const snapshot = await getDocs(q);
                                    
                                    if (!snapshot.empty) {
                                        const crData = snapshot.docs[0].data();
                                        console.log('[DueList] âœ… Found Class Rep:', { year, dept, crData });
                                        foundCRData = crData;
                                        break;
                                    }
                                } catch (e) {
                                    // Collection might not exist, continue
                                    continue;
                                }
                            }
                            if (foundCRData) break;
                        }
                        
                        if (foundCRData) {
                            const joiningYear = foundCRData.joiningYear;
                            const departmentId = foundCRData.departmentId;
                            
                            console.log('[DueList] ðŸ“‹ Step 2: From Class Rep Document:', { joiningYear, departmentId });
                            
                            if (joiningYear && departmentId) {
                                setAdvisorJoiningYear(joiningYear);
                                const deptCode = resolveDeptCode(departmentId);
                                setAdvisorDept(deptCode);
                                setupSubscriptions(advisorId);
                                fetchStudents(joiningYear, deptCode);
                                return;
                            }
                        } else {
                            console.log('[DueList] âš ï¸ No Class Rep found with this facultyId');
                        }
                    } catch (e) {
                        console.warn('[DueList] Error querying classrepresentative:', e);
                    }

                    // Fallback: Use advisedReps from staffAdvisors document
                    try {
                        const saRef = doc(db, 'staffAdvisors', advisorId);
                        const saSnap = await getDoc(saRef);
                        if (saSnap.exists()) {
                            const saData = saSnap.data();
                            const reps = saData.advisedReps || [];
                            if (reps.length > 0) {
                                const joiningYear = reps[0].joiningYear;
                                const departmentId = reps[0].departmentId;
                                
                                console.log('[DueList] ðŸ“‹ Fallback from staffAdvisors:', { joiningYear, departmentId });
                                
                                if (joiningYear && departmentId) {
                                    setAdvisorJoiningYear(joiningYear);
                                    const deptCode = resolveDeptCode(departmentId);
                                    setAdvisorDept(deptCode);
                                    setupSubscriptions(advisorId);
                                    fetchStudents(joiningYear, deptCode);
                                    return;
                                }
                            }
                        }
                    } catch (e) {
                        console.warn('[DueList] Error reading staffAdvisors fallback:', e);
                    }

                    // Last resort fallback: Use faculty data
                    const dept = resolveDeptCode(data.departmentId || data.department || 'UNKNOWN');
                    const batchYear = data.advisorJoiningYear || data.joiningYear;
                    setAdvisorJoiningYear(batchYear);
                    setAdvisorDept(dept);
                    setupSubscriptions(advisorId);
                    fetchStudents(batchYear, dept);
                } else {
                    Alert.alert('Access Denied', 'Only Staff Advisors can access this page.');
                    router.back();
                }
            } else {
                // Class Rep flow: resolve advisorId from classrepresentative collection
                try {
                    const currentEmail = user.email?.toLowerCase().trim();
                    const years = ['year1', 'year2', 'year3', 'year4', 'year_1', 'year_2', 'year_3', 'year_4'];
                    const departments = ['CSE', 'IT', 'ECE', 'EEE', 'MECH', 'CIVIL'];

                    let foundCRData = null;

                    for (const year of years) {
                        for (const dept of departments) {
                            try {
                                const crRef = collection(db, 'classrepresentative', year, `department_${dept}`);

                                // Prefer authUid match, fallback to email match
                                let snapshot = await getDocs(query(crRef, where('authUid', '==', user.uid)));

                                if (snapshot.empty && currentEmail) {
                                    snapshot = await getDocs(query(crRef, where('email', '==', currentEmail)));
                                }

                                if (!snapshot.empty) {
                                    foundCRData = snapshot.docs[0].data();
                                    console.log('[DueList] âœ… Class Rep found for dues lookup:', { year, dept, foundCRData });
                                    break;
                                }
                            } catch (e) {
                                // Collection might not exist, continue
                                continue;
                            }
                        }
                        if (foundCRData) break;
                    }

                    if (foundCRData) {
                        const advisorId = foundCRData.facultyId || foundCRData.advisorId || foundCRData.assignedBy;
                        const joiningYear = foundCRData.joiningYear || foundCRData.year;
                        const departmentId = foundCRData.departmentId || foundCRData.departmentName || foundCRData.department;

                        if (!advisorId) {
                            Alert.alert('Not Connected', 'Your account is not linked to a Staff Advisor yet.');
                            setLoading(false);
                            return;
                        }

                        setUserRole('rep');
                        setUserData(foundCRData);

                        if (joiningYear && departmentId) {
                            const deptCode = resolveDeptCode(departmentId);
                            setAdvisorJoiningYear(joiningYear);
                            setAdvisorDept(deptCode);
                        }

                        setupSubscriptions(advisorId);
                        if (joiningYear && departmentId) {
                            fetchStudents(joiningYear, resolveDeptCode(departmentId));
                        }
                        return;
                    }
                } catch (e) {
                    console.warn('[DueList] Error resolving Class Rep advisor:', e);
                }

                const userRef = doc(db, 'users', user.uid);
                const userSnap = await getDoc(userRef);
                if (userSnap.exists()) {
                    const data = userSnap.data();
                    setUserRole('rep');
                    setUserData(data);

                    const advisorId = data.linkedStaffAdvisorId;
                    if (!advisorId) {
                        Alert.alert('Not Connected', 'Your account is not linked to a Staff Advisor yet.');
                        setLoading(false);
                        return;
                    }

                    const batchYear = data.advisorJoiningYear || data.joiningYear;
                    const dept = resolveDeptCode(data.departmentId || data.department || 'UNKNOWN');
                    setAdvisorJoiningYear(batchYear);
                    setAdvisorDept(dept);
                    setupSubscriptions(advisorId);
                    // For reps, we only need to fetch students if they open a due, 
                    // but we can pre-fetch for the progress bars
                    fetchStudents(batchYear, dept);
                } else {
                    setLoading(false);
                }
            }
        } catch (error) {
            console.error('Error loading role:', error);
            setLoading(false);
        }
    };

    const setupSubscriptions = (advisorId) => {
        if (!advisorId) return;
        const duesRef = collection(db, 'staffAdvisors', advisorId, 'dues');

        const unsubscribe = onSnapshot(duesRef, (snap) => {
            const duesList = snap.docs.map(doc => ({
                id: doc.id,
                advisorId: advisorId,
                ...doc.data()
            })).sort((a, b) => (b.createdAt?.toMillis() || 0) - (a.createdAt?.toMillis() || 0));
            setDues(duesList);
            // If the expanded due was deleted, collapse it
            if (expandedDueId && !duesList.find(d => d.id === expandedDueId)) {
                setExpandedDueId(null);
            }
        }, (err) => {
            console.error('Dues subscription error:', err);
        });

        return unsubscribe;
    };

    const [fetchingStudents, setFetchingStudents] = useState(false);

    const fetchStudents = async (joiningYear, deptCode) => {
        if (!joiningYear || !deptCode) {
            console.warn('[DueList] Missing joiningYear or deptCode for student fetch');
            return;
        }

        setFetchingStudents(true);
        console.log(`[DueList] ðŸ” Step 3: Fetching Students - JoiningYear=${joiningYear}, DeptCode=${deptCode}`);

        try {
            // Convert joining year to year document ID
            // e.g., 2023 -> year3
            const yearId = convertJoiningYearToYearId(joiningYear);
            console.log(`[DueList] Step 3a: Converted JoiningYear ${joiningYear} -> ${yearId}`);

            // Build the correct path with the resolved department code
            // Path: students/{yearId}/departments/{deptCode}/students
            const studentsPath = `students/${yearId}/departments/${deptCode}/students`;
            console.log(`[DueList] Step 3b: Fetching from path: ${studentsPath}`);

            // Fetch all student documents from the nested collection
            const studentsRef = collection(db, studentsPath);
            const snapshot = await getDocs(studentsRef);

            // DEBUG LOGGING - CRITICAL
            console.log('[DueList] Step 3c: Retrieved student documents', {
                yearDoc: yearId,
                departmentId: deptCode,
                studentCount: snapshot.size
            });

            const studentsList = snapshot.docs.map(doc => ({
                id: doc.id,
                ...doc.data(),
                name: doc.data().name || 
                       (doc.data().firstName ? `${doc.data().firstName}${doc.data().lastName ? ' ' + doc.data().lastName : ''}` : 'Student')
            }));

            // Sort by name
            studentsList.sort((a, b) => (a.name || '').localeCompare(b.name || ''));

            console.log(`[DueList] âœ… Step 3 Complete: Successfully fetched ${studentsList.length} students from ${yearId}/${deptCode}`);
            setStudents(studentsList);
        } catch (error) {
            console.error('[DueList] âŒ Step 3 Failed - Error fetching students:', error);
            Alert.alert('Error', 'Failed to fetch students: ' + error.message);
            setStudents([]);
        } finally {
            setFetchingStudents(false);
            setLoading(false);
        }
    };

    const handleAddDue = async () => {
        if (!newDueFor.trim() || !newDueAmount.trim()) {
            Alert.alert('Error', 'Please fill all fields');
            return;
        }

        const amountNum = parseFloat(newDueAmount);
        if (isNaN(amountNum)) {
            Alert.alert('Error', 'Amount must be a number');
            return;
        }

        if (fetchingStudents) {
            Alert.alert('Please Wait', 'Students list is still loading. Try again in a moment.');
            return;
        }

        if (students.length === 0) {
            Alert.alert('Wait!', 'No students found for your class. Dues must have at least one student to be created.');
            return;
        }

        try {
            const advisorId = auth.currentUser.uid;
            const duesRef = collection(db, 'staffAdvisors', advisorId, 'dues');

            const dueData = {
                dueFor: newDueFor.trim(),
                amount: amountNum,
                createdAt: serverTimestamp(),
                createdBy: advisorId,
                year: advisorJoiningYear,
                department: advisorDept,
                paidCount: 0,
                totalCount: students.length
            };

            // DEBUG LOGGING - Faculty â†’ Class Rep â†’ Students â†’ Due
            const yearLevel = convertJoiningYearToYearId(advisorJoiningYear);
            console.log('[DueList] Step 4: Creating Due with students from Faculty â†’ Class Rep â†’ Students flow', {
                yearDoc: yearLevel,
                departmentId: advisorDept,
                studentCount: students.length
            });

            const docRef = await addDoc(duesRef, dueData);
            console.log(`[DueList] Step 4a: Created Due document ID: ${docRef.id}. Now copying ${students.length} students...`);

            // Create students subcollection for this due
            // Each student record: { studentName, hasPaid: false, paidMarkedBy: null, ... }
            const studentBatch = [];
            for (const student of students) {
                const studentDueRef = doc(db, 'staffAdvisors', advisorId, 'dues', docRef.id, 'students', student.id);
                studentBatch.push(setDoc(studentDueRef, {
                    studentName: student.name,
                    hasPaid: false,
                    paidMarkedBy: null,
                    rollNo: student.rollNo || student.rollNumber || ''
                }));
            }

            if (studentBatch.length > 0) {
                await Promise.all(studentBatch);
                console.log(`[DueList] Step 4b: Successfully copied ${studentBatch.length} students to Due subcollection.`);
            }

            setNewDueFor('');
            setNewDueAmount('');
            setShowAddModal(false);
            Alert.alert('Success', `Due created with ${students.length} students.`);
        } catch (error) {
            console.error('Error adding due:', error);
            Alert.alert('Error', 'Failed to create due: ' + error.message);
        }
    };

    const handleDeleteDue = (dueId) => {
        Alert.alert(
            "Delete Due",
            "Are you sure you want to delete this due entry and all its payment records?",
            [
                { text: "Cancel", style: "cancel" },
                {
                    text: "Delete",
                    style: "destructive",
                    onPress: async () => {
                        try {
                            const advisorId = auth.currentUser.uid;
                            await deleteDoc(doc(db, 'staffAdvisors', advisorId, 'dues', dueId));
                            // Subcollection will remain but the main entry is gone. 
                            // In a production app, we might use a cloud function to clean up.
                        } catch (e) {
                            console.error("Error deleting due:", e);
                            Alert.alert("Error", "Failed to delete due");
                        }
                    }
                }
            ]
        );
    };

    const handleClearAllDues = () => {
        Alert.alert(
            "Delete All Dues",
            "Are you sure you want to delete all dues and their payment records? This cannot be undone.",
            [
                { text: "Cancel", style: "cancel" },
                {
                    text: "Delete All",
                    style: "destructive",
                    onPress: async () => {
                        try {
                            const advisorId = auth.currentUser.uid;
                            
                            // Get all dues
                            const duesRef = collection(db, 'staffAdvisors', advisorId, 'dues');
                            const duesSnapshot = await getDocs(duesRef);
                            
                            // Delete each due and its students subcollection
                            for (const dueDoc of duesSnapshot.docs) {
                                const dueId = dueDoc.id;
                                
                                // Delete all students in this due
                                const studentsRef = collection(db, 'staffAdvisors', advisorId, 'dues', dueId, 'students');
                                const studentsSnapshot = await getDocs(studentsRef);
                                
                                for (const studentDoc of studentsSnapshot.docs) {
                                    await deleteDoc(studentDoc.ref);
                                }
                                
                                // Delete the due itself
                                await deleteDoc(doc(db, 'staffAdvisors', advisorId, 'dues', dueId));
                            }
                            
                            console.log('[DueList] âœ… Successfully deleted all dues and their records');
                            Alert.alert('Success', 'All dues have been deleted.');
                            // The subscription should automatically refresh the list
                        } catch (e) {
                            console.error('Error clearing all dues:', e);
                            Alert.alert('Error', 'Failed to clear dues: ' + e.message);
                        }
                    }
                }
            ]
        );
    };

    const handleTogglePayment = async (due, studentId, currentStatus, paidMarkedBy) => {
        if (!userRole) {
            return;
        }

        // If Class Rep is trying to toggle a payment marked by advisor, prevent it
        if (userRole === 'rep' && paidMarkedBy === 'advisor') {
            Alert.alert('Cannot Modify', 'This payment was marked by the Staff Advisor and cannot be changed.');
            return;
        }

        try {
            const studentRef = doc(db, 'staffAdvisors', due.advisorId, 'dues', due.id, 'students', studentId);
            const dueRef = doc(db, 'staffAdvisors', due.advisorId, 'dues', due.id);

            const newMarkedBy = userRole === 'faculty' ? 'advisor' : 'rep';
            const newPaidStatus = !currentStatus;

            await updateDoc(studentRef, {
                hasPaid: newPaidStatus,
                paidMarkedBy: newPaidStatus ? newMarkedBy : null
            });

            // Update aggregate count on the main due document
            const newPaidCount = (due.paidCount || 0) + (currentStatus ? -1 : 1);
            await updateDoc(dueRef, {
                paidCount: newPaidCount
            });
        } catch (e) {
            console.error('Error updating payment:', e);
        }
    };

    const DueItem = ({ due }) => {
        const isExpanded = expandedDueId === due.id;
        const [dueStudents, setDueStudents] = useState([]);
        const [dueStudentsLoading, setDueStudentsLoading] = useState(false);

        useEffect(() => {
            let unsub = () => { };
            if (isExpanded) {
                setDueStudentsLoading(true);
                const studentsRef = collection(db, 'staffAdvisors', due.advisorId, 'dues', due.id, 'students');
                unsub = onSnapshot(studentsRef, (snap) => {
                    const list = snap.docs.map(doc => ({ id: doc.id, ...doc.data() }));
                    setDueStudents(list.sort((a, b) => (a.studentName || '').localeCompare(b.studentName || '')));
                    setDueStudentsLoading(false);
                });
            }
            return () => unsub();
        }, [isExpanded, due.id, due.advisorId]);

        const paidCount = due.paidCount || 0;
        const totalCount = due.totalCount || 0;

        return (
            <View style={styles.dueCard}>
                <View style={styles.dueHeaderRow}>
                    <TouchableOpacity
                        style={styles.dueHeaderClickable}
                        onPress={() => setExpandedDueId(isExpanded ? null : due.id)}
                    >
                        <View style={styles.dueIconContainer}>
                            <Ionicons name="receipt" size={24} color="#fff" />
                        </View>
                        <View style={styles.dueHeaderTextCol}>
                            <Text style={styles.dueTitle}>{due.dueFor}</Text>
                            <Text style={styles.dueStats}>{paidCount} of {totalCount} paid</Text>
                        </View>
                    </TouchableOpacity>

                    <View style={styles.dueActions}>
                        {userRole === 'faculty' && (
                            <>
                                <TouchableOpacity style={styles.actionIconCell}>
                                    <Ionicons name="pencil" size={20} color="#16a085" />
                                </TouchableOpacity>
                                <TouchableOpacity
                                    style={styles.actionIconCell}
                                    onPress={() => handleDeleteDue(due.id)}
                                >
                                    <Ionicons name="trash-outline" size={20} color="#e74c3c" />
                                </TouchableOpacity>
                            </>
                        )}
                        <TouchableOpacity
                            onPress={() => setExpandedDueId(isExpanded ? null : due.id)}
                            style={styles.expandIconCell}
                        >
                            <Ionicons name={isExpanded ? "chevron-up" : "chevron-down"} size={22} color="#666" />
                        </TouchableOpacity>
                    </View>
                </View>

                {isExpanded && (
                    <View style={styles.dueDetails}>
                        <View style={styles.progressBarContainer}>
                            <View style={[styles.progressFill, { width: totalCount > 0 ? `${(paidCount / totalCount) * 100}%` : '0%' }]} />
                        </View>

                        <View style={styles.studentsList}>
                            {dueStudentsLoading && dueStudents.length === 0 ? (
                                <ActivityIndicator size="small" color="#16a085" style={{ marginVertical: 20 }} />
                            ) : dueStudents.length === 0 ? (
                                <Text style={styles.innerEmptyText}>No student records found.</Text>
                            ) : (
                                dueStudents.map((student) => {
                                    const isLocked = userRole === 'rep' && student.paidMarkedBy === 'advisor';
                                    return (
                                    <View key={student.id} style={[styles.studentItem, !student.hasPaid && styles.unpaidStudentItem]}>
                                        <View style={styles.studentInfo}>
                                            <Text style={styles.studentRollNo}>{student.rollNo || '--'}</Text>
                                            <Text style={[styles.studentNameText, !student.hasPaid && styles.unpaidStudentName]}>{student.studentName}</Text>
                                            {isLocked && <Text style={styles.lockedByAdvisor}>Locked by Advisor</Text>}
                                        </View>
                                        <View style={styles.checkboxContainer}>
                                            <TouchableOpacity
                                                onPress={() => handleTogglePayment(due, student.id, student.hasPaid, student.paidMarkedBy)}
                                                disabled={isLocked}
                                                activeOpacity={isLocked ? 1 : 0.7}
                                            >
                                                <Ionicons
                                                    name={student.hasPaid ? "checkbox" : "square-outline"}
                                                    size={32}
                                                    color={student.hasPaid ? "#16a085" : "#e74c3c"}
                                                    style={isLocked && { opacity: 0.6 }}
                                                />
                                            </TouchableOpacity>
                                            {isLocked && (
                                                <View style={styles.lockIcon}>
                                                    <Ionicons name="lock-closed" size={14} color="#e74c3c" />
                                                </View>
                                            )}
                                        </View>
                                    </View>
                                    );
                                })
                            )}
                        </View>
                    </View>
                )}
            </View>
        );
    };



    if (loading) {
        return (
            <View style={styles.centerContainer}>
                <ActivityIndicator size="large" color="#16a085" />
                <Text style={styles.loadingText}>Loading Dues...</Text>
            </View>
        );
    }

    return (
        <SafeAreaView style={styles.container}>
            <View style={styles.coloredHeader}>
                <TouchableOpacity onPress={() => router.back()} style={styles.backButton}>
                    <Ionicons name="arrow-back" size={24} color="#fff" />
                </TouchableOpacity>
                <View style={styles.headerContent}>
                    <Text style={styles.headerTitle}>Due Management</Text>
                    <Text style={styles.headerSubtitle}>{advisorDept} - {advisorJoiningYear} Batch</Text>
                </View>
            </View>

            <ScrollView contentContainerStyle={styles.content}>
                {userRole === 'faculty' && (
                    <TouchableOpacity style={styles.createTaskButton} onPress={() => setShowAddModal(true)}>
                        <Ionicons name="add-circle" size={24} color="#fff" />
                        <Text style={styles.createTaskButtonText}>Create New Due</Text>
                    </TouchableOpacity>
                )}

                {userRole === 'faculty' && (
                    <TouchableOpacity style={styles.deleteAllButton} onPress={handleClearAllDues}>
                        <Ionicons name="trash" size={20} color="#e74c3c" />
                        <Text style={styles.deleteAllButtonText}>Delete All Dues</Text>
                    </TouchableOpacity>
                )}

                <Text style={styles.sectionHeading}>Active Dues</Text>

                {dues.length > 0 ? (
                    dues.map(due => <DueItem key={due.id} due={due} />)
                ) : (
                    <View style={styles.emptyState}>
                        <Ionicons name="card-outline" size={80} color="#ddd" />
                        <Text style={styles.emptyStateText}>No dues created yet.</Text>
                    </View>
                )}
            </ScrollView>

            {/* Add Due Modal */}
            <Modal visible={showAddModal} transparent animationType="fade">
                <View style={styles.modalOverlay}>
                    <View style={styles.modalContent}>
                        <View style={styles.modalHeader}>
                            <Text style={styles.modalTitle}>New Due Entry</Text>
                            <TouchableOpacity onPress={() => setShowAddModal(false)}>
                                <Ionicons name="close" size={24} color="#2c3e50" />
                            </TouchableOpacity>
                        </View>

                        <Text style={styles.inputLabel}>Due For</Text>
                        <TextInput
                            style={styles.input}
                            placeholder="e.g. Lab Fee, Tour Fee"
                            value={newDueFor}
                            onChangeText={setNewDueFor}
                            placeholderTextColor="#bdc3c7"
                        />

                        <Text style={styles.inputLabel}>Due Amount (â‚¹)</Text>
                        <TextInput
                            style={styles.input}
                            placeholder="e.g. 500"
                            value={newDueAmount}
                            onChangeText={setNewDueAmount}
                            keyboardType="numeric"
                            placeholderTextColor="#bdc3c7"
                        />

                        <TouchableOpacity style={styles.submitButton} onPress={handleAddDue}>
                            <Text style={styles.submitButtonText}>Create Due</Text>
                        </TouchableOpacity>
                    </View>
                </View>
            </Modal>
        </SafeAreaView>
    );
};

const styles = StyleSheet.create({
    container: {
        flex: 1,
        backgroundColor: '#f5f7f9',
    },
    coloredHeader: {
        backgroundColor: '#16a085',
        paddingHorizontal: 16,
        paddingTop: 48,
        paddingBottom: 20,
        flexDirection: 'row',
        alignItems: 'center',
    },
    backButton: {
        marginRight: 12,
    },
    headerContent: {
        flex: 1,
    },
    headerTitle: {
        color: '#fff',
        fontSize: 20,
        fontWeight: 'bold',
    },
    headerSubtitle: {
        color: 'rgba(255,255,255,0.8)',
        fontSize: 12,
    },
    addIconButton: {
        padding: 4,
    },
    content: {
        padding: 16,
    },
    createTaskButton: {
        backgroundColor: '#234e63',
        borderRadius: 12,
        padding: 16,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        marginBottom: 24,
        elevation: 4,
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.2,
        shadowRadius: 5,
    },
    createTaskButtonText: {
        color: '#fff',
        fontSize: 16,
        fontWeight: 'bold',
        marginLeft: 10,
    },
    deleteAllButton: {
        backgroundColor: '#fff',
        borderColor: '#e74c3c',
        borderWidth: 1.5,
        borderRadius: 12,
        padding: 14,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        marginBottom: 24,
        elevation: 2,
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 2 },
        shadowOpacity: 0.1,
        shadowRadius: 3,
    },
    deleteAllButtonText: {
        color: '#e74c3c',
        fontSize: 15,
        fontWeight: '600',
        marginLeft: 10,
    },
    sectionHeading: {
        fontSize: 14,
        fontWeight: 'bold',
        color: '#333',
        marginBottom: 16,
        textTransform: 'uppercase',
        letterSpacing: 1,
    },
    dueCard: {
        backgroundColor: '#fff',
        borderRadius: 14,
        marginBottom: 16,
        overflow: 'hidden',
        elevation: 3,
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 2 },
        shadowOpacity: 0.1,
        shadowRadius: 4,
    },
    dueHeaderRow: {
        flexDirection: 'row',
        alignItems: 'center',
        padding: 16,
    },
    dueHeaderClickable: {
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
    },
    dueIconContainer: {
        width: 44,
        height: 44,
        borderRadius: 10,
        backgroundColor: '#234e63',
        justifyContent: 'center',
        alignItems: 'center',
        marginRight: 16,
    },
    dueHeaderTextCol: {
        flex: 1,
    },
    dueTitle: {
        fontSize: 18,
        fontWeight: 'bold',
        color: '#2c3e50',
    },
    dueStats: {
        fontSize: 14,
        color: '#7f8c8d',
        marginTop: 2,
    },
    dueActions: {
        flexDirection: 'row',
        alignItems: 'center',
    },
    actionIconCell: {
        padding: 8,
        marginLeft: 4,
    },
    expandIconCell: {
        padding: 8,
        marginLeft: 4,
    },
    dueDetails: {
        paddingHorizontal: 20,
        paddingBottom: 20,
        borderTopWidth: 1,
        borderTopColor: '#f0f0f0',
    },
    progressBarContainer: {
        height: 8,
        backgroundColor: '#eee',
        borderRadius: 4,
        marginTop: 16,
        marginBottom: 20,
        overflow: 'hidden',
    },
    progressFill: {
        height: '100%',
        backgroundColor: '#16a085',
    },
    studentsList: {
        maxHeight: 400,
    },
    studentItem: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingVertical: 14,
        paddingHorizontal: 12,
        borderBottomWidth: 1,
        borderBottomColor: '#f5f5f5',
        borderRadius: 8,
    },
    unpaidStudentItem: {
        backgroundColor: '#ffebee',
        borderLeftWidth: 4,
        borderLeftColor: '#e74c3c',
    },
    studentInfo: {
        flex: 1,
    },
    studentRollNo: {
        fontSize: 12,
        color: '#95a5a6',
        marginBottom: 2,
    },
    studentNameText: {
        fontSize: 16,
        color: '#2c3e50',
        fontWeight: '500',
    },
    unpaidStudentName: {
        color: '#c0392b',
        fontWeight: '600',
    },
    lockedByAdvisor: {
        fontSize: 10,
        color: '#e74c3c',
        marginTop: 2,
        fontStyle: 'italic',
    },
    checkboxContainer: {
        position: 'relative',
        justifyContent: 'center',
        alignItems: 'center',
    },
    lockIcon: {
        position: 'absolute',
        bottom: -4,
        right: -4,
        backgroundColor: '#fff',
        borderRadius: 8,
        padding: 2,
        borderWidth: 1,
        borderColor: '#e74c3c',
    },
    loadingText: {
        marginTop: 12,
        color: '#7f8c8d',
        fontSize: 14,
    },
    centerContainer: {
        flex: 1,
        justifyContent: 'center',
        alignItems: 'center',
        backgroundColor: '#f5f7f9',
    },
    emptyState: {
        alignItems: 'center',
        justifyContent: 'center',
        marginTop: 60,
    },
    emptyStateText: {
        fontSize: 16,
        color: '#95a5a6',
        marginTop: 10,
    },
    modalOverlay: {
        flex: 1,
        backgroundColor: 'rgba(0,0,0,0.6)',
        justifyContent: 'center',
        alignItems: 'center',
    },
    modalContent: {
        backgroundColor: '#fff',
        borderRadius: 20,
        padding: 24,
        width: '85%',
        elevation: 10,
    },
    modalHeader: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        marginBottom: 20,
    },
    modalTitle: {
        fontSize: 18,
        fontWeight: 'bold',
        color: '#2c3e50',
    },
    inputLabel: {
        fontSize: 13,
        fontWeight: 'bold',
        color: '#7f8c8d',
        marginBottom: 8,
    },
    input: {
        backgroundColor: '#f8f9fa',
        borderRadius: 10,
        padding: 14,
        fontSize: 14,
        color: '#333',
        marginBottom: 16,
        borderWidth: 1,
        borderColor: '#eee',
    },
    submitButton: {
        backgroundColor: '#16a085',
        borderRadius: 10,
        padding: 16,
        alignItems: 'center',
        marginTop: 10,
    },
    submitButtonText: {
        color: '#fff',
        fontSize: 16,
        fontWeight: 'bold',
    },
    innerEmptyText: {
        fontSize: 14,
        color: '#95a5a6',
        textAlign: 'center',
        marginTop: 10,
    },
});

export default DueListScreen;

