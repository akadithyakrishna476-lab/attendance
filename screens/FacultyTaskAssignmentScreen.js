import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useRouter } from 'expo-router';
import { addDoc, collection, deleteDoc, doc, getDoc, getDocs, onSnapshot, serverTimestamp, updateDoc, writeBatch } from 'firebase/firestore';
import { useEffect, useRef, useState } from 'react';
import {
    ActivityIndicator,
    Alert,
    Animated,
    Dimensions,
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
import { getCurrentAcademicYear, getYearDisplayLabel } from '../utils/academicYearManager';
import { resolveDeptCode } from '../utils/todoHelpers';

const { width } = Dimensions.get('window');

const FacultyTaskAssignmentScreen = () => {
    const router = useRouter();
    const [selectedYear, setSelectedYear] = useState(1);
    const [academicYear, setAcademicYear] = useState(2025);
    const [tasks, setTasks] = useState([]);
    const [loading, setLoading] = useState(false);
    const [studentsLoading, setStudentsLoading] = useState(false);
    const [showCreateModal, setShowCreateModal] = useState(false);
    const [taskTitle, setTaskTitle] = useState('');
    const [taskDescription, setTaskDescription] = useState('');
    const [startDate, setStartDate] = useState('');
    const [dueDate, setDueDate] = useState('');
    const [students, setStudents] = useState([]);
    const [departmentId, setDepartmentId] = useState(null);
    const [collegeId, setCollegeId] = useState(null);
    const [advisorYearId, setAdvisorYearId] = useState(null);
    const [assignedRepId, setAssignedRepId] = useState(null);
    const [assignedRepName, setAssignedRepName] = useState('');
    const [expandedTaskId, setExpandedTaskId] = useState(null);
    const [editingTask, setEditingTask] = useState(null);
    const [userRole, setUserRole] = useState(null);

    const scrollAnim = useRef(new Animated.Value(0)).current;
    const taskUnsubRef = useRef(null);

    useEffect(() => {
        let isMounted = true;
        const init = async () => {
            const year = await getCurrentAcademicYear();
            if (isMounted) setAcademicYear(year);
            const savedYear = await AsyncStorage.getItem('faculty_task_year');
            if (savedYear && isMounted) setSelectedYear(parseInt(savedYear, 10));
            await loadFacultyData(isMounted);
        };
        init();
        return () => { isMounted = false; };
    }, []);

    useEffect(() => {
        if (auth.currentUser?.uid && departmentId) {
            const unsub = setupTasksSubscription();
            return unsub;
        }
    }, [auth.currentUser?.uid, selectedYear, departmentId]);

    useEffect(() => {
        let isMounted = true;
        if (departmentId && selectedYear) {
            fetchStudents(departmentId, selectedYear, isMounted);
        }
        return () => { isMounted = false; };
    }, [departmentId, selectedYear]);

    const loadFacultyData = async (isMounted) => {
        try {
            const currentUser = auth.currentUser;
            if (!currentUser) return;

            const userRef = doc(db, 'users', currentUser.uid);
            const facultyRef = doc(db, 'faculty', currentUser.uid);
            const staffAdvisorRef = doc(db, 'staffAdvisors', currentUser.uid);
            const [userSnap, facultySnap, staffAdvisorSnap] = await Promise.all([
                getDoc(userRef),
                getDoc(facultyRef),
                getDoc(staffAdvisorRef)
            ]);

            if (!isMounted) return;

            const userData = userSnap.exists() ? userSnap.data() : {};
            const facultyData = facultySnap.exists() ? facultySnap.data() : {};
            const staffAdvisorData = staffAdvisorSnap.exists() ? staffAdvisorSnap.data() : {};

            const resolvedCollegeId = userData.collegeId || facultyData.collegeId || null;
            let resolvedDept =
                staffAdvisorData.departmentId ||
                userData.departmentId ||
                userData.departmentCode ||
                facultyData.departmentId ||
                facultyData.departmentCode ||
                null;
            const resolvedDeptName = staffAdvisorData.departmentName || userData.departmentName || facultyData.departmentName || '';

            resolvedDept = resolveDeptCode(resolvedDept, resolvedDeptName);

            setCollegeId(resolvedCollegeId);
            setDepartmentId(resolvedDept);
            setAdvisorYearId(staffAdvisorData.yearId || null);
            setUserRole(userData.role || facultyData.role || 'faculty');

            const advisedReps = Array.isArray(staffAdvisorData.advisedReps) ? staffAdvisorData.advisedReps : [];
            const preferredRep = advisedReps.find(rep =>
                (rep.joiningYear?.toString() || '') === (staffAdvisorData.joiningYear?.toString() || '')
            ) || advisedReps[0] || null;

            setAssignedRepId(preferredRep?.repId || null);
            setAssignedRepName(preferredRep?.repName || preferredRep?.name || '');
        } catch (error) {
            console.error('Error loading faculty data:', error);
        }
    };

    const setupTasksSubscription = () => {
        if (!auth.currentUser?.uid || !departmentId) return;

        setLoading(true);
        const yearCollectionId = `year_${selectedYear}`;
        const tasksRef = collection(db, 'taskAssignments', departmentId, yearCollectionId);

        const unsub = onSnapshot(tasksRef, (snapshot) => {
            const allTasks = snapshot.docs.map(doc => ({
                id: doc.id,
                ...doc.data()
            })).sort((a, b) => (b.createdAt?.toMillis() || 0) - (a.createdAt?.toMillis() || 0));
            setTasks(allTasks);
            setLoading(false);
        }, (error) => {
            console.error('Error loading tasks:', error);
            setLoading(false);
        });

        return unsub;
    };

    const fetchStudents = async (dept, year, isMounted) => {
        if (!dept || !year) return;
        setStudentsLoading(true);
        try {
            const yearId = `year${year}`;
            const studentsRef = collection(db, 'students', yearId, 'departments', dept, 'students');
            const snapshot = await getDocs(studentsRef);

            if (!isMounted) return;

            const studentsList = snapshot.docs.map(doc => ({
                id: doc.id,
                ...doc.data(),
                completed: false
            })).sort((a, b) => {
                const rollA = parseInt(a.rollNo || a.rollNumber || 0, 10);
                const rollB = parseInt(b.rollNo || b.rollNumber || 0, 10);
                return rollA - rollB;
            });

            setStudents(studentsList);
        } catch (error) {
            console.error('❌ Error loading students:', error);
            if (isMounted) setStudents([]);
        } finally {
            if (isMounted) setStudentsLoading(false);
        }
    };

    const handleYearSelect = (year) => {
        setSelectedYear(year);
        setTasks([]);
        AsyncStorage.setItem('faculty_task_year', year.toString()).catch(e => console.error(e));
    };

    const handleDeleteTask = (task) => {
        Alert.alert(
            'Delete Task',
            'Are you sure you want to delete this task?',
            [
                { text: 'Cancel', style: 'cancel' },
                {
                    text: 'Delete',
                    style: 'destructive',
                    onPress: async () => {
                        try {
                            setLoading(true);
                            const yearCollectionId = `year_${selectedYear}`;
                            const taskRef = doc(db, 'taskAssignments', departmentId, yearCollectionId, task.id);
                            await deleteDoc(taskRef);
                            Alert.alert('Success', 'Task deleted successfully');
                        } catch (error) {
                            console.error('Error deleting task:', error);
                            Alert.alert('Error', 'Failed to delete task');
                        } finally {
                            setLoading(false);
                        }
                    }
                }
            ]
        );
    };

    const handleClearAllTasks = () => {
        if (tasks.length === 0) return;

        Alert.alert(
            'Clear All Tasks',
            `Are you sure you want to delete ALL ${tasks.length} tasks for Year ${selectedYear}?`,
            [
                { text: 'Cancel', style: 'cancel' },
                {
                    text: 'Delete All',
                    style: 'destructive',
                    onPress: async () => {
                        try {
                            setLoading(true);
                            const batch = writeBatch(db);
                            const yearCollectionId = `year_${selectedYear}`;
                            tasks.forEach(task => {
                                const taskRef = doc(db, 'taskAssignments', departmentId, yearCollectionId, task.id);
                                batch.delete(taskRef);
                            });
                            await batch.commit();
                            Alert.alert('Success', 'All tasks deleted.');
                        } catch (error) {
                            console.error('Error clearing tasks:', error);
                        } finally {
                            setLoading(false);
                        }
                    }
                }
            ]
        );
    };

    const handleEditTask = (task) => {
        setTaskTitle(task.title);
        setTaskDescription(task.description || '');
        setStartDate(task.startDate || '');
        setDueDate(task.dueDate || '');
        setEditingTask(task);
        setShowCreateModal(true);
    };

    const handleCreateTask = () => {
        setEditingTask(null);
        setTaskTitle('');
        setTaskDescription('');
        setStartDate('');
        setDueDate('');
        setShowCreateModal(true);
    };

    const formatDatePickerInput = (text) => {
        const cleaned = text.replace(/[^0-9]/g, '');
        let formatted = cleaned;
        if (cleaned.length > 2) formatted = `${cleaned.slice(0, 2)}/${cleaned.slice(2)}`;
        if (cleaned.length > 4) formatted = `${cleaned.slice(0, 2)}/${cleaned.slice(2, 4)}/${cleaned.slice(4, 8)}`;
        return formatted.slice(0, 10);
    };

    const isValidDateStr = (dateStr) => {
        if (!dateStr) return true;
        if (dateStr.length !== 10) return false;
        const [d, m, y] = dateStr.split('/').map(Number);
        if (isNaN(d) || isNaN(m) || isNaN(y)) return false;
        const dt = new Date(y, m - 1, d);
        return dt && dt.getMonth() + 1 === m;
    };

    const handleSaveTask = async () => {
        try {
            if (!taskTitle.trim()) {
                Alert.alert('Error', 'Please enter a task title');
                return;
            }
            if ((startDate && !isValidDateStr(startDate)) || (dueDate && !isValidDateStr(dueDate))) {
                Alert.alert('Error', 'Invalid date format (DD/MM/YYYY)');
                return;
            }
            if (students.length === 0) {
                Alert.alert('No Students', 'No students found to assign.');
                return;
            }
            if (!assignedRepId) {
                Alert.alert('Error', 'No representative assigned.');
                return;
            }

            setLoading(true);

            const assignedStudentsList = students.map(student => ({
                studentId: student.id,
                rollNumber: student.rollNumber || student.rollNo,
                name: student.name,
                completed: false,
                completionDate: null
            }));

            if (editingTask) {
                assignedStudentsList.forEach(newStudent => {
                    const existing = editingTask.students?.find(s => s.studentId === newStudent.studentId);
                    if (existing) {
                        newStudent.completed = existing.completed;
                        newStudent.completionDate = existing.completionDate || null;
                    }
                });
            }

            const taskData = {
                title: taskTitle.trim(),
                description: taskDescription.trim() || '',
                startDate: startDate.trim(),
                dueDate: dueDate.trim(),
                advisorId: auth.currentUser.uid,
                updatedAt: serverTimestamp(),
                year: selectedYear,
                departmentId: departmentId,
                students: assignedStudentsList,
                subTasks: editingTask?.subTasks || [],
                status: 'active',
                assignedTo: assignedRepId
            };

            const yearCollectionId = `year_${selectedYear}`;
            const tasksCollectionRef = collection(db, 'taskAssignments', departmentId, yearCollectionId);

            if (editingTask) {
                await updateDoc(doc(tasksCollectionRef, editingTask.id), taskData);
                Alert.alert('Success', 'Task updated');
            } else {
                taskData.createdAt = serverTimestamp();
                await addDoc(tasksCollectionRef, taskData);
                Alert.alert('Success', 'Task assigned');
            }

            setShowCreateModal(false);
            setEditingTask(null);
        } catch (error) {
            console.error('Error saving task:', error);
            Alert.alert('Error', 'Failed to save task');
        } finally {
            setLoading(false);
        }
    };

    const handleToggleStudentStatus = async (task, studentId) => {
        try {
            const studentIndex = task.students.findIndex(s => s.studentId === studentId);
            if (studentIndex === -1) return;
            const updatedStudents = [...task.students];
            const newStatus = !updatedStudents[studentIndex].completed;
            updatedStudents[studentIndex] = {
                ...updatedStudents[studentIndex],
                completed: newStatus,
                completionDate: newStatus ? new Date().toISOString() : null
            };
            const yearCollectionId = `year_${selectedYear}`;
            await updateDoc(doc(db, 'taskAssignments', departmentId, yearCollectionId, task.id), {
                students: updatedStudents,
                updatedAt: serverTimestamp()
            });
        } catch (e) { console.error(e); }
    };

    const handleSelectAll = async (task, shouldComplete) => {
        try {
            const updatedStudents = task.students.map(s => ({
                ...s,
                completed: shouldComplete,
                completionDate: shouldComplete ? new Date().toISOString() : null
            }));
            const yearCollectionId = `year_${selectedYear}`;
            await updateDoc(doc(db, 'taskAssignments', departmentId, yearCollectionId, task.id), {
                students: updatedStudents,
                updatedAt: serverTimestamp()
            });
        } catch (e) { console.error(e); }
    };

    const getCheckboxColor = (student, dueDateStr) => {
        if (!student.completed) return '#ccc';
        if (!dueDateStr) return '#16a085';
        try {
            const [d, m, y] = dueDateStr.split('/').map(Number);
            const dueDateObj = new Date(y, m - 1, d, 23, 59, 59);
            const completionDateObj = new Date(student.completionDate);
            return completionDateObj > dueDateObj ? '#f39c12' : '#16a085';
        } catch (e) { return '#16a085'; }
    };

    const renderTaskItem = (task) => {
        const isExpanded = expandedTaskId === task.id;
        const completedCount = task.students?.filter(s => s.completed).length || 0;
        const totalCount = task.students?.length || 0;
        const allSelected = totalCount > 0 && completedCount === totalCount;

        return (
            <View key={task.id} style={styles.taskCard}>
                <View style={styles.taskHeaderRow}>
                    <TouchableOpacity style={styles.taskHeaderLeftSection} onPress={() => setExpandedTaskId(isExpanded ? null : task.id)}>
                        <View style={styles.taskHeaderLeft}>
                            <View style={styles.taskIconContainer}>
                                <Ionicons name="clipboard" size={22} color="#fff" />
                            </View>
                            <View style={styles.taskHeaderText}>
                                <Text style={styles.taskTitle}>{task.title}</Text>
                                <Text style={styles.taskStats}>{completedCount} of {totalCount} completed</Text>
                                <Text style={styles.taskDatesText}>
                                    {task.startDate || task.dueDate ?
                                        `${task.startDate || 'No start'} | ${task.dueDate || 'No deadline'}` :
                                        "No deadline"
                                    }
                                </Text>
                            </View>
                        </View>
                    </TouchableOpacity>
                    <View style={styles.taskHeaderActions}>
                        <TouchableOpacity onPress={() => handleEditTask(task)} style={styles.iconButtonAction}>
                            <Ionicons name="pencil" size={18} color="#16a085" />
                        </TouchableOpacity>
                        <TouchableOpacity onPress={() => handleDeleteTask(task)} style={styles.iconButtonAction}>
                            <Ionicons name="trash" size={18} color="#e74c3c" />
                        </TouchableOpacity>
                        <TouchableOpacity onPress={() => setExpandedTaskId(isExpanded ? null : task.id)} style={styles.iconButtonAction}>
                            <Ionicons name={isExpanded ? "chevron-up" : "chevron-down"} size={22} color="#666" />
                        </TouchableOpacity>
                    </View>
                </View>

                {isExpanded && (
                    <View style={styles.taskDetails}>
                        {task.description ? <Text style={styles.taskDescription}>{task.description}</Text> : null}
                        <View style={styles.progressBarContainer}>
                            <View style={[styles.progressFill, { width: `${totalCount > 0 ? (completedCount / totalCount) * 100 : 0}%` }]} />
                        </View>
                        <View style={styles.selectAllRow}>
                            <Text style={styles.selectAllLabel}>Mark All Completed</Text>
                            <TouchableOpacity onPress={() => handleSelectAll(task, !allSelected)}>
                                <Ionicons name={allSelected ? "checkbox" : "square-outline"} size={26} color={allSelected ? "#16a085" : "#ccc"} />
                            </TouchableOpacity>
                        </View>
                        <ScrollView style={styles.studentsList} nestedScrollEnabled={true}>
                            {task.students?.map((student, index) => (
                                <View key={student.studentId || index} style={styles.studentItem}>
                                    <View style={styles.studentInfo}>
                                        <Text style={styles.studentRollNo}>{student.rollNumber || student.rollNo}</Text>
                                        <Text style={styles.studentNameText}>{student.name}</Text>
                                    </View>
                                    <TouchableOpacity onPress={() => handleToggleStudentStatus(task, student.studentId)}>
                                        <Ionicons
                                            name={student.completed ? "checkbox" : "square-outline"}
                                            size={28}
                                            color={getCheckboxColor(student, task.dueDate)}
                                        />
                                    </TouchableOpacity>
                                </View>
                            ))}
                        </ScrollView>
                    </View>
                )}
            </View>
        );
    };

    return (
        <SafeAreaView style={styles.container}>
            <View style={styles.coloredHeader}>
                <View style={styles.headerLeftContainer}>
                    <TouchableOpacity onPress={() => router.back()} style={styles.backButton}>
                        <Ionicons name="arrow-back" size={24} color="#fff" />
                    </TouchableOpacity>
                    <View style={styles.headerContent}>
                        <Text style={styles.headerTitleSmall}>Task Assignment</Text>
                        <Text style={styles.headerDateText}>{new Date().toISOString().split('T')[0]}</Text>
                    </View>
                </View>
                <TouchableOpacity style={styles.headerAddButton} onPress={handleCreateTask}>
                    <Ionicons name="add" size={30} color="#fff" />
                </TouchableOpacity>
            </View>

            <View style={styles.yearTabsContainer}>
                <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                    {[1, 2, 3, 4].map(year => (
                        <TouchableOpacity
                            key={year}
                            style={[styles.yearTab, selectedYear === year && styles.yearTabActive]}
                            onPress={() => handleYearSelect(year)}
                        >
                            <Text style={[styles.yearTabText, selectedYear === year && styles.yearTabTextActive]}>
                                {getYearDisplayLabel(year)}
                            </Text>
                        </TouchableOpacity>
                    ))}
                </ScrollView>
            </View>

            {tasks.length > 0 && (
                <View style={styles.clearAllContainer}>
                    <TouchableOpacity style={styles.clearAllButton} onPress={handleClearAllTasks}>
                        <Ionicons name="trash-outline" size={16} color="#e74c3c" />
                        <Text style={styles.clearAllText}>Clear All Tasks (Year {selectedYear})</Text>
                    </TouchableOpacity>
                </View>
            )}

            <ScrollView
                style={styles.contentScroll}
                contentContainerStyle={styles.contentPadding}
                onScroll={Animated.event([{ nativeEvent: { contentOffset: { y: scrollAnim } } }], { useNativeDriver: false })}
            >
                {loading && tasks.length === 0 ? (
                    <ActivityIndicator size="large" color="#16a085" style={{ marginTop: 50 }} />
                ) : tasks.length === 0 ? (
                    <View style={styles.emptyContainer}>
                        <Ionicons name="clipboard-outline" size={80} color="#ddd" />
                        <Text style={styles.emptyText}>No Tasks Found</Text>
                        <Text style={styles.emptySubtext}>Tap the + icon in the header to create a new task.</Text>
                    </View>
                ) : (
                    tasks.map(renderTaskItem)
                )}
                <View style={{ height: 40 }} />
            </ScrollView>

            <Modal visible={showCreateModal} animationType="slide" transparent={true}>
                <View style={styles.modalOverlay}>
                    <View style={styles.modalContent}>
                        <View style={styles.modalHeader}>
                            <Text style={styles.modalTitle}>{editingTask ? "Edit Assignment" : "New Assignment"}</Text>
                            <TouchableOpacity onPress={() => setShowCreateModal(false)}>
                                <Ionicons name="close" size={24} color="#666" />
                            </TouchableOpacity>
                        </View>
                        <ScrollView contentContainerStyle={{ padding: 20 }}>
                            <Text style={styles.inputLabel}>Task Title</Text>
                            <TextInput
                                style={styles.textInput}
                                value={taskTitle}
                                onChangeText={setTaskTitle}
                                placeholder="e.g. Assignment 2"
                            />
                            <Text style={styles.inputLabel}>Description (Optional)</Text>
                            <TextInput
                                style={[styles.textInput, { height: 80 }]}
                                value={taskDescription}
                                onChangeText={setTaskDescription}
                                multiline
                                placeholder="Enter details..."
                            />
                            <View style={styles.dateRow}>
                                <View style={{ flex: 1, marginRight: 10 }}>
                                    <Text style={styles.inputLabel}>Start Date</Text>
                                    <TextInput
                                        style={styles.textInput}
                                        value={startDate}
                                        onChangeText={(t) => setStartDate(formatDatePickerInput(t))}
                                        keyboardType="numeric"
                                        placeholder="DD/MM/YYYY"
                                    />
                                </View>
                                <View style={{ flex: 1 }}>
                                    <Text style={styles.inputLabel}>Due Date</Text>
                                    <TextInput
                                        style={styles.textInput}
                                        value={dueDate}
                                        onChangeText={(t) => setDueDate(formatDatePickerInput(t))}
                                        keyboardType="numeric"
                                        placeholder="DD/MM/YYYY"
                                    />
                                </View>
                            </View>
                            <TouchableOpacity style={styles.saveButton} onPress={handleSaveTask}>
                                <Text style={styles.saveButtonText}>{editingTask ? "Update Assignment" : "Assign to Class"}</Text>
                            </TouchableOpacity>
                        </ScrollView>
                    </View>
                </View>
            </Modal>
        </SafeAreaView>
    );
};

const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: '#f9f9f9' },
    coloredHeader: { backgroundColor: '#0f5f73', padding: 20, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    headerLeftContainer: { flexDirection: 'row', alignItems: 'center', flex: 1 },
    backButton: { marginRight: 15 },
    headerContent: { flex: 1 },
    headerTitleSmall: { fontSize: 20, fontWeight: '700', color: '#fff' },
    headerDateText: { color: 'rgba(255,255,255,0.8)', fontSize: 13, marginTop: 2 },
    headerAddButton: { padding: 5 },
    yearTabsContainer: { backgroundColor: '#fff', paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#eee' },
    yearTab: { paddingHorizontal: 20, paddingVertical: 8, marginRight: 10, borderRadius: 20, backgroundColor: '#f0f0f0', marginLeft: 10 },
    yearTabActive: { backgroundColor: '#0f5f73' },
    yearTabText: { color: '#666', fontWeight: '600' },
    yearTabTextActive: { color: '#fff' },
    clearAllContainer: { paddingHorizontal: 20, paddingTop: 15 },
    clearAllButton: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-end', padding: 5 },
    clearAllText: { color: '#e74c3c', fontSize: 12, fontWeight: '600', marginLeft: 5 },
    contentScroll: { flex: 1 },
    contentPadding: { padding: 16 },
    taskCard: { backgroundColor: '#fff', borderRadius: 16, marginBottom: 16, padding: 16, shadowColor: '#000', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.05, shadowRadius: 10, elevation: 3 },
    taskHeaderRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    taskHeaderLeftSection: { flex: 1 },
    taskHeaderLeft: { flexDirection: 'row', alignItems: 'center' },
    taskIconContainer: { width: 40, height: 40, borderRadius: 20, backgroundColor: '#234e63', alignItems: 'center', justifyContent: 'center', marginRight: 12 },
    taskHeaderText: { flex: 1 },
    taskTitle: { fontSize: 17, fontWeight: '700', color: '#2c3e50' },
    taskStats: { fontSize: 13, color: '#7f8c8d', marginTop: 2 },
    taskDatesText: { fontSize: 11, color: '#16a085', fontWeight: '600', marginTop: 4 },
    taskHeaderActions: { flexDirection: 'row' },
    iconButtonAction: { padding: 6, marginLeft: 6 },
    taskDetails: { marginTop: 16, borderTopWidth: 1, borderTopColor: '#f1f1f1', paddingTop: 16 },
    taskDescription: { fontSize: 14, color: '#576574', marginBottom: 15, lineHeight: 20 },
    progressBarContainer: { height: 6, backgroundColor: '#f0f0f0', borderRadius: 3, overflow: 'hidden', marginBottom: 15 },
    progressFill: { height: '100%', backgroundColor: '#16a085', borderRadius: 3 },
    selectAllRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#f1f1f1', marginBottom: 5 },
    selectAllLabel: { fontSize: 14, fontWeight: '700', color: '#34495e' },
    studentsList: { maxHeight: 350 },
    studentItem: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: '#fafafa' },
    studentInfo: { flex: 1 },
    studentRollNo: { fontSize: 11, color: '#95a5a6', fontWeight: '600' },
    studentNameText: { fontSize: 14, fontWeight: '500', color: '#2c3e50', marginTop: 2 },
    emptyContainer: { alignItems: 'center', marginTop: 100, paddingHorizontal: 40 },
    emptyText: { fontSize: 20, fontWeight: '700', color: '#bdc3c7', marginTop: 20 },
    emptySubtext: { fontSize: 14, color: '#95a5a6', textAlign: 'center', marginTop: 10 },
    modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' },
    modalContent: { backgroundColor: '#fff', borderTopLeftRadius: 30, borderTopRightRadius: 30, height: '80%' },
    modalHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 20, borderBottomWidth: 1, borderBottomColor: '#eee' },
    modalTitle: { fontSize: 18, fontWeight: '700', color: '#2c3e50' },
    inputLabel: { fontSize: 14, fontWeight: '600', color: '#34495e', marginBottom: 8, marginTop: 15 },
    textInput: { backgroundColor: '#f8f9fa', borderRadius: 10, padding: 12, fontSize: 15, borderWidth: 1, borderColor: '#e9ecef', color: '#2c3e50' },
    dateRow: { flexDirection: 'row', marginTop: 5 },
    saveButton: { backgroundColor: '#0f5f73', padding: 16, borderRadius: 12, alignItems: 'center', marginTop: 30, marginBottom: 50 },
    saveButtonText: { color: '#fff', fontSize: 16, fontWeight: '700' },
});

export default FacultyTaskAssignmentScreen;
