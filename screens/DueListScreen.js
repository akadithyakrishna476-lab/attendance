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
    serverTimestamp,
    setDoc,
    updateDoc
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

                    // CORRECT FLOW: Get joining year AND departmentId from staffAdvisors/{advisorId}
                    try {
                        const saRef = doc(db, 'staffAdvisors', advisorId);
                        const saSnap = await getDoc(saRef);
                        if (saSnap.exists()) {
                            const saData = saSnap.data();
                            const reps = saData.advisedReps || [];
                            if (reps.length > 0) {
                                const joiningYear = reps[0].joiningYear;
                                const departmentId = reps[0].departmentId;
                                
                                console.log('[DueList] 📋 From staffAdvisors:', { joiningYear, departmentId });
                                
                                if (joiningYear && departmentId) {
                                    setAdvisorJoiningYear(joiningYear);
                                    const deptCode = resolveDeptCode(departmentId);
                                    setAdvisorDept(deptCode);
                                    setupSubscriptions(advisorId);
                                    fetchStudents(joiningYear, deptCode); // Pass resolved deptCode
                                    return;
                                }
                            }
                        }
                    } catch (e) {
                        console.warn('[DueList] Error reading staffAdvisors:', e);
                    }

                    // Fallback: Use faculty data if staffAdvisors data is missing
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
        console.log(`[DueList] 🔍 Fetching Students: JoiningYear=${joiningYear}, DeptCode=${deptCode}`);

        try {
            // Convert joining year to year document ID
            // e.g., 2023 -> year3
            const yearId = convertJoiningYearToYearId(joiningYear);
            console.log(`[DueList] Converted ${joiningYear} -> ${yearId}`);

            // Build the correct path with the resolved department code
            const studentsPath = `students/${yearId}/departments/${deptCode}/students`;
            console.log(`[DueList] 📂 Fetching from path: ${studentsPath}`);

            // Fetch all student documents from the nested collection
            const studentsRef = collection(db, studentsPath);
            const snapshot = await getDocs(studentsRef);

            // DEBUG LOGGING - CRITICAL
            console.log("Year Doc:", yearId);
            console.log("Department ID:", deptCode);
            console.log("Students Snapshot Size:", snapshot.size);

            const studentsList = snapshot.docs.map(doc => ({
                id: doc.id,
                ...doc.data(),
                name: doc.data().name || 
                       (doc.data().firstName ? `${doc.data().firstName}${doc.data().lastName ? ' ' + doc.data().lastName : ''}` : 'Student')
            }));

            // Sort by name
            studentsList.sort((a, b) => (a.name || '').localeCompare(b.name || ''));

            console.log(`[DueList] ✅ Successfully fetched ${studentsList.length} students from ${yearId}/${deptCode}`);
            setStudents(studentsList);
        } catch (error) {
            console.error('[DueList] ❌ Error fetching students:', error);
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

            // DEBUG LOGGING - CRITICAL
            const yearLevel = convertJoiningYearToYearId(advisorJoiningYear);
            console.log("Year Doc:", yearLevel);
            console.log("Department ID:", advisorDept);
            console.log("Students Snapshot Size:", students.length);

            const docRef = await addDoc(duesRef, dueData);
            console.log(`[DueList] Created Due document ID: ${docRef.id}. Now adding ${students.length} students...`);

            // Create students subcollection for this due
            const studentBatch = [];
            for (const student of students) {
                const studentDueRef = doc(db, 'staffAdvisors', advisorId, 'dues', docRef.id, 'students', student.id);
                studentBatch.push(setDoc(studentDueRef, {
                    studentName: student.name,
                    hasPaid: false,
                    rollNo: student.rollNo || student.rollNumber || ''
                }));
            }

            if (studentBatch.length > 0) {
                await Promise.all(studentBatch);
                console.log(`[DueList] Successfully added ${studentBatch.length} students to subcollection.`);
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

    const handleTogglePayment = async (due, studentId, currentStatus) => {
        if (userRole !== 'faculty') {
            Alert.alert('Permission Denied', 'Only Staff Advisors can edit payment status.');
            return;
        }

        try {
            const studentRef = doc(db, 'staffAdvisors', due.advisorId, 'dues', due.id, 'students', studentId);
            const dueRef = doc(db, 'staffAdvisors', due.advisorId, 'dues', due.id);

            await updateDoc(studentRef, {
                hasPaid: !currentStatus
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
                                dueStudents.map((student) => (
                                    <View key={student.id} style={styles.studentItem}>
                                        <View style={styles.studentInfo}>
                                            <Text style={styles.studentRollNo}>{student.rollNo || '--'}</Text>
                                            <Text style={styles.studentNameText}>{student.studentName}</Text>
                                        </View>
                                        <TouchableOpacity
                                            onPress={() => handleTogglePayment(due, student.id, student.hasPaid)}
                                            disabled={userRole !== 'faculty'}
                                        >
                                            <Ionicons
                                                name={student.hasPaid ? "checkbox" : "square-outline"}
                                                size={32}
                                                color={student.hasPaid ? "#16a085" : "#ddd"}
                                            />
                                        </TouchableOpacity>
                                    </View>
                                ))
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
                {userRole === 'faculty' && (
                    <TouchableOpacity onPress={() => setShowAddModal(true)} style={styles.addIconButton}>
                        <Ionicons name="add" size={30} color="#fff" />
                    </TouchableOpacity>
                )}
            </View>

            <ScrollView contentContainerStyle={styles.content}>
                {userRole === 'faculty' && (
                    <TouchableOpacity style={styles.createTaskButton} onPress={() => setShowAddModal(true)}>
                        <Ionicons name="add-circle" size={24} color="#fff" />
                        <Text style={styles.createTaskButtonText}>Create New Due</Text>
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

                        <Text style={styles.inputLabel}>Due Amount (₹)</Text>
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
        borderBottomWidth: 1,
        borderBottomColor: '#f5f5f5',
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
    }
});

export default DueListScreen;
