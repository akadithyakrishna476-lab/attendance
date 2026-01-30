import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import { useNavigation } from 'expo-router';
import {
  addDoc,
  collection,
  collectionGroup,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  updateDoc,
  where
} from 'firebase/firestore';
import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator, Alert, BackHandler, FlatList,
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

const TodoListScreen = () => {
  const navigation = useNavigation();
  // Hardware back: go to previous screen if possible
  useFocusEffect(
    useCallback(() => {
      const onBackPress = () => {
        if (navigation.canGoBack()) {
          navigation.goBack();
          return true;
        }
        return false;
      };
      const subscription = BackHandler.addEventListener('hardwareBackPress', onBackPress);
      return () => subscription.remove();
    }, [navigation])
  );
  const [tasks, setTasks] = useState([]);
  const [showAddModal, setShowAddModal] = useState(false);
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [filterStatus, setFilterStatus] = useState('all'); // all, pending, completed
  const [sortBy, setSortBy] = useState('date'); // date

  // Real-time Firestore States
  const [loading, setLoading] = useState(true);
  const [userRole, setUserRole] = useState(null); // 'faculty' | 'rep'
  const [facultyId, setFacultyId] = useState(null);
  const [advisorJoiningYear, setAdvisorJoiningYear] = useState(null);
  const [advisorName, setAdvisorName] = useState(null);
  const [advisorDept, setAdvisorDept] = useState(null); // Added
  const [myDept, setMyDept] = useState(null); // Added
  const [userData, setUserData] = useState(null);
  const [noAdvisor, setNoAdvisor] = useState(false);
  const [hiddenTaskCount, setHiddenTaskCount] = useState(0);

  // Edit State
  const [editingTask, setEditingTask] = useState(null);
  const [showEditModal, setShowEditModal] = useState(false);
  const [editTaskTitle, setEditTaskTitle] = useState('');

  // Sub-tasks State
  const [newSubTasks, setNewSubTasks] = useState([]);
  const [subTaskInput, setSubTaskInput] = useState('');

  useEffect(() => {
    loadUserStatus();
  }, []);

  const loadUserStatus = async () => {
    try {
      setLoading(true);
      const user = auth.currentUser;
      if (!user) {
        console.warn('[TodoList] No authenticated user');
        setLoading(false);
        return;
      }

      console.log('[TodoList] Authenticated User Email:', user.email);

      // Check if faculty
      const facultyRef = doc(db, 'faculty', user.uid);
      const facultySnap = await getDoc(facultyRef);

      if (facultySnap.exists()) {
        const data = facultySnap.data();
        console.log('[TodoList] Detected Faculty. isStaffAdvisor:', data.isStaffAdvisor, 'Batch:', data.advisorJoiningYear);
        setUserData(data);
        setUserRole('faculty');
        setFacultyId(user.uid);
        if (data.isStaffAdvisor && data.advisorJoiningYear) {
          setAdvisorJoiningYear(data.advisorJoiningYear);
          const facultyDeptRaw = data.departmentId || data.department || data.departmentCode || 'UNKNOWN';
          const facultyDept = resolveDeptCode(facultyDeptRaw);
          setupRealtimeSubscriptions(user.uid, data.advisorJoiningYear, facultyDept);
        } else {
          console.warn('[TodoList] Faculty user is not a Staff Advisor or missing batch year');
          setLoading(false);
        }
      } else {
        // Check if Rep (in users collection)
        const userDocRef = doc(db, 'users', user.uid);
        const userSnap = await getDoc(userDocRef);

        let uYear, uDept;

        if (userSnap.exists()) {
          const data = userSnap.data();
          console.log('[TodoList] Resolved Role: rep');
          setUserData(data);
          setUserRole('rep');

          uYear = data.joiningYear || data.year || data.batch || data.admissionYear;
          uDept = data.department || data.departmentCode || data.departmentId || data.dept || data.deptCode;
          // PRIORITY: Check for Persisted Advisor Link
          if (data.linkedStaffAdvisorId) {
            console.log('[TodoList] Found stored Staff Advisor Link:', data.linkedStaffAdvisorId);
            setFacultyId(data.linkedStaffAdvisorId);
            setAdvisorName(data.linkedStaffAdvisorName || 'Staff Advisor');
            // Use stored year or own year
            const advYear = data.advisorJoiningYear || data.joiningYear;
            setAdvisorJoiningYear(advYear);
            const repDeptRaw = data.departmentId || data.department || data.departmentCode || 'UNKNOWN';
            const repDept = resolveDeptCode(repDeptRaw);
            console.log('[TodoList] Using stored Advisor link. Year:', advYear, 'Dept:', repDept);
            setupRealtimeSubscriptions(data.linkedStaffAdvisorId, advYear, repDept);
            return;
          }
        } else {
          setUserRole('rep');
          console.log('[TodoList] Resolved Role: rep (user not in users collection, checking students)');
        }

        // Attempt 1: Try with Users collection data
        let advisorFound = false;
        if (uYear && uDept) {
          console.log('[TodoList] Trying with Users data:', { uYear, uDept });
          advisorFound = await findAdvisor(uYear, uDept, false); // Don't set error yet
        }

        if (advisorFound) return;

        console.log('[TodoList] Users data match failed or incomplete. Checking students collection...');

        // Attempt 2: Check 'students' collection group
        const studentsQuery = query(
          collectionGroup(db, 'students'),
          where('email', '==', user.email)
        );

        const studentsSnap = await getDocs(studentsQuery);
        if (!studentsSnap.empty) {
          const studentData = studentsSnap.docs[0].data();
          console.log('[TodoList] Found data in students collection:', studentData);

          const sYear = studentData.joiningYear || studentData.year || studentData.batch;
          // Check all possible department fields including departmentName which is common in manual entries
          const sDept = studentData.departmentName || studentData.department || studentData.departmentCode || studentData.dept || studentData.departmentId;

          // MERGE DATA: Use Student data if available, otherwise fallback to User data
          const finalYear = sYear || uYear;
          const finalDept = sDept || uDept;

          if (finalYear && finalDept) {
            console.log('[TodoList] Trying with Combined data:', { finalYear, finalDept });
            await findAdvisor(finalYear, finalDept, true); // Set error if fails this time
            return;
          }
        }

        console.warn('[TodoList] Rep profile incomplete and no advisor found via fallback.');

        // LAST RESORT: Try subscribing with whatever data we have
        if (uYear && uDept) {
          console.log('[TodoList] Subscribing with User Profile data as fallback.');
          const resolvedDept = resolveDeptCode(uDept);
          setupRealtimeSubscriptions(null, uYear, resolvedDept);
        } else {
          setNoAdvisor(true);
          setLoading(false);
        }
      }
    } catch (error) {
      console.error('[TodoList] Error in loadUserStatus:', error);
      setLoading(false);
    }
  };

  const findAdvisor = async (joiningYear, dept, setError = true) => {
    setMyDept(dept);
    console.log('[TodoList] Searching for Staff Advisor. Year:', joiningYear, 'Dept:', dept);

    const targetYearStr = joiningYear.toString();
    const targetYearNum = parseInt(joiningYear);

    try {
      console.log('[TodoList] Finding advisor for Year:', targetYearStr, 'Dept:', dept);
      const facultyRef = collection(db, 'faculty');
      const qString = query(facultyRef, where('advisorJoiningYear', '==', targetYearStr));
      const qNumber = !isNaN(targetYearNum) ? query(facultyRef, where('advisorJoiningYear', '==', targetYearNum)) : null;

      const [snapString, snapNumber] = await Promise.all([
        getDocs(qString),
        qNumber ? getDocs(qNumber) : Promise.resolve({ docs: [] })
      ]);

      // Merge results, removing duplicates by ID
      const mergedDocs = [...snapString.docs, ...snapNumber.docs];
      const uniqueDocsMap = new Map();
      mergedDocs.forEach(d => uniqueDocsMap.set(d.id, d));
      const facultySnapDocs = Array.from(uniqueDocsMap.values());

      console.log(`[TodoList] Found ${facultySnapDocs.length} advisors in faculty collection.`);

      const normalizeDept = (d) => {
        if (!d) return '';
        const s = d.toString().toUpperCase().trim();
        // Map common abbreviations to full names
        const map = {
          'IT': 'INFORMATION TECHNOLOGY',
          'CSE': 'COMPUTER SCIENCE',
          'CS': 'COMPUTER SCIENCE',
          'ECE': 'ELECTRONICS AND COMMUNICATION',
          'EEE': 'ELECTRONICS AND ELECTRICAL',
          'MECH': 'MECHANICAL ENGINEERING',
          'CIVIL': 'CIVIL ENGINEERING',
          'AIDS': 'ARTIFICIAL INTELLIGENCE'
        };
        return map[s] || s;
      };

      const targetDeptNorm = normalizeDept(dept);
      console.log(`[TodoList] Target Dept Normalized: "${targetDeptNorm}"`);

      const matchingAdvisors = facultySnapDocs.filter(doc => {
        const fData = doc.data();
        const fDept = fData.departmentName || fData.department || fData.dept || fData.departmentId;
        const fDeptNorm = normalizeDept(fDept);

        // Fuzzy matching for department
        const deptMatch = fDeptNorm === targetDeptNorm ||
          (fDeptNorm && targetDeptNorm && (fDeptNorm.includes(targetDeptNorm) || targetDeptNorm.includes(fDeptNorm)));

        console.log(`[TodoList] Checking Faculty: ${fData.name}, Dept: "${fDept}" -> Norm: "${fDeptNorm}". Match: ${deptMatch}`);

        return deptMatch;
      });


      if (matchingAdvisors.length > 0) {
        const advisorDoc = matchingAdvisors[0];
        const advisorData = advisorDoc.data();
        const advisorYear = advisorData.advisorJoiningYear || advisorData.joiningYear;

        console.log('[TodoList] Found advisor in faculty:', advisorData.name, 'ID:', advisorDoc.id);

        setFacultyId(advisorDoc.id);
        setAdvisorName(advisorData.name || 'Staff Advisor');
        setAdvisorDept(advisorData.departmentName || 'Unknown Dept');
        setAdvisorJoiningYear(advisorYear);

        const resolvedDept = resolveDeptCode(dept);
        setupRealtimeSubscriptions(advisorDoc.id, advisorYear, resolvedDept);
        setNoAdvisor(false);
        return true;
      }

      // Attempt 2: Search 'staffAdvisors' collection
      console.log('[TodoList] Checking staffAdvisors collection...');
      const saRef = collection(db, 'staffAdvisors');
      const saSnap = await getDocs(query(saRef, where('isStaffAdvisor', '==', true)));

      const saMatch = saSnap.docs.find(d => {
        const dData = d.data();
        const dYear = dData.joiningYear;
        const dDept = dData.departmentId || dData.departmentName || dData.department || '';
        const dDeptCode = resolveDeptCode(dDept);
        const targetDeptCode = resolveDeptCode(dept);

        return dYear?.toString() === targetYearStr && dDeptCode === targetDeptCode;
      });

      if (saMatch) {
        const saData = saMatch.data();
        console.log('[TodoList] Found advisor in staffAdvisors:', saData.advisorName);

        setFacultyId(saMatch.id);
        setAdvisorName(saData.advisorName || 'Staff Advisor');
        setAdvisorDept(saData.departmentName || 'Unknown Dept');
        setAdvisorJoiningYear(saData.joiningYear);

        const resolvedDept = resolveDeptCode(dept);
        setupRealtimeSubscriptions(saMatch.id, saData.joiningYear, resolvedDept);
        setNoAdvisor(false);
        return true;
      }

      console.warn('[TodoList] No matching Staff Advisor found.');

      if (setError) {
        setNoAdvisor(true);
        setLoading(false);
      }

      return false;
    } catch (error) {
      console.error('[TodoList] Error in findAdvisor:', error);
      if (setError) {
        setNoAdvisor(true);
        setLoading(false);
      }
      return false;
    }
  };

  const setupRealtimeSubscriptions = (fId, year, dept) => {
    console.log('[TodoList] Subscribing to tasks for Advisor:', fId, 'Year:', year, 'Dept:', dept);

    // Use the passed department parameter or fall back to userData
    const deptRaw = dept || userData?.departmentId || userData?.department || userData?.departmentCode || 'UNKNOWN';
    const departmentCode = resolveDeptCode(deptRaw);
    const deptDoc = `department_${departmentCode}`;
    // Ensure year is converted to string for consistent path construction
    const yearValue = year ? year.toString() : 'UNKNOWN';
    const yearSubcol = `year_${yearValue}`;

    console.log('[TodoList] DEBUG PATH: todos /', deptDoc, '/', yearSubcol);
    console.log('[TodoList] Current Role:', userRole, 'UID:', auth.currentUser?.uid);

    // Query hierarchical structure
    const tasksRef = collection(db, 'todos', deptDoc, yearSubcol);

    const unsubscribe = onSnapshot(tasksRef, (snap) => {
      console.log(`[TodoList] Snapshot received for path: todos/${deptDoc}/${yearSubcol}`);
      console.log(`[TodoList] Found ${snap.size} tasks in Firestore.`);

      const tasksList = snap.docs
        .map(doc => {
          const data = doc.data();
          return {
            id: doc.id,
            ...data,
            completed: data.status === 'completed',
            deptDoc: deptDoc,  // Store for later operations
            yearSubcol: yearSubcol
          };
        });

      console.log(`[TodoList] ${tasksList.length} tasks loaded.`);
      setTasks(tasksList);
      setLoading(false);
    }, (error) => {
      console.error("[TodoList] Task subscription error:", error);
      setLoading(false);
    });

    return unsubscribe;
  };

  const handleAddTask = async () => {
    if (!newTaskTitle.trim()) {
      Alert.alert('Error', 'Please enter task title');
      return;
    }

    try {
      const deptRaw = userData?.departmentId || userData?.department || userData?.departmentCode || 'UNKNOWN';
      const departmentCode = resolveDeptCode(deptRaw);
      const deptDoc = `department_${departmentCode}`;
      const yearValue = advisorJoiningYear ? advisorJoiningYear.toString() : 'UNKNOWN';
      const yearSubcol = `year_${yearValue}`;

      await addDoc(collection(db, 'todos', deptDoc, yearSubcol), {
        title: newTaskTitle.trim(),
        subTasks: newSubTasks,
        status: 'pending',
        lockedByAdvisor: false,
        createdBy: auth.currentUser?.uid,
        completedBy: null,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });

      setNewTaskTitle('');
      setNewSubTasks([]);
      setSubTaskInput('');
      setShowAddModal(false);
    } catch (error) {
      console.error('Error adding task:', error);
      Alert.alert('Error', 'Failed to add task');
    }
  };

  const addSubTask = () => {
    if (!subTaskInput.trim()) return;
    setNewSubTasks([...newSubTasks, { title: subTaskInput.trim(), completed: false }]);
    setSubTaskInput('');
  };

  const removeSubTask = (index) => {
    const updated = [...newSubTasks];
    updated.splice(index, 1);
    setNewSubTasks(updated);
  };

  const handleEditTask = (task) => {
    setEditingTask(task);
    setEditTaskTitle(task.title);
    setNewSubTasks(task.subTasks || []);
    setSubTaskInput('');
    setShowEditModal(true);
  };

  const handleUpdateTask = async () => {
    if (!editTaskTitle.trim()) {
      Alert.alert('Error', 'Please enter task title');
      return;
    }

    try {
      const taskRef = doc(db, 'todos', editingTask.deptDoc, editingTask.yearSubcol, editingTask.id);
      await updateDoc(taskRef, {
        title: editTaskTitle.trim(),
        subTasks: newSubTasks,
        updatedAt: serverTimestamp()
      });

      setShowEditModal(false);
      setEditingTask(null);
      setNewSubTasks([]);
      setSubTaskInput('');
      Alert.alert('Success', 'Task updated successfully');
    } catch (error) {
      console.error('Error updating task:', error);
      Alert.alert('Error', 'Failed to update task');
    }
  };

  const handleToggleTask = async (task) => {
    // Permission check for Class Reps
    if (userRole === 'rep' && task.lockedByAdvisor) {
      Alert.alert(
        'Task Locked',
        'This task has been marked as completed and locked by your Staff Advisor.'
      );
      return;
    }

    try {
      const taskRef = doc(db, 'todos', task.deptDoc, task.yearSubcol, task.id);
      const newStatus = task.completed ? 'pending' : 'completed';

      const updatedSubTasks = task.subTasks
        ? task.subTasks.map((st) => ({
          ...st,
          completed: newStatus === 'completed' ? true : st.completed,
        }))
        : [];

      const updateData = {
        status: newStatus,
        subTasks: updatedSubTasks,
        completedBy: newStatus === 'completed' ? userRole : null,
        completedAt: newStatus === 'completed' ? serverTimestamp() : null,
        updatedAt: serverTimestamp(),
      };

      // If Faculty is toggling, also update the lock status
      if (userRole === 'faculty') {
        updateData.lockedByAdvisor = newStatus === 'completed';
      }

      await updateDoc(taskRef, updateData);
    } catch (error) {
      console.error('Error updating task status:', error);
    }
  };

  const handleToggleSubTask = async (task, subTaskIndex) => {
    // Permission check for Class Reps
    if (userRole === 'rep' && task.lockedByAdvisor) {
      Alert.alert(
        'Task Locked',
        'This task is locked by your Staff Advisor. Please contact them to make changes.'
      );
      return;
    }

    try {
      const taskRef = doc(db, 'todos', task.deptDoc, task.yearSubcol, task.id);
      const updatedSubTasks = [...(task.subTasks || [])];
      updatedSubTasks[subTaskIndex] = {
        ...updatedSubTasks[subTaskIndex],
        completed: !updatedSubTasks[subTaskIndex].completed,
      };

      await updateDoc(taskRef, {
        subTasks: updatedSubTasks,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      console.error('Error toggling subtask:', error);
    }
  };

  const handleDeleteSubTask = async (task, subTaskIndex) => {
    // Permission check: Only faculty can delete sub-tasks
    if (userRole !== 'faculty') {
      Alert.alert('Permission Denied', 'Only Staff Advisors can delete checklist items.');
      return;
    }

    // Permission check: Faculty cannot delete sub-tasks if the main task is completed by them
    if (task.completed && task.completedBy === 'faculty') {
      Alert.alert(
        'Cannot Delete',
        'Cannot delete checklist items from a completed task. Please mark the task as pending first.'
      );
      return;
    }

    Alert.alert(
      'Delete Checklist Item',
      'Are you sure you want to delete this checklist item?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          onPress: async () => {
            try {
              const taskRef = doc(db, 'todos', task.deptDoc, task.yearSubcol, task.id);
              const updatedSubTasks = [...(task.subTasks || [])];
              updatedSubTasks.splice(subTaskIndex, 1);

              await updateDoc(taskRef, {
                subTasks: updatedSubTasks,
                updatedAt: serverTimestamp()
              });
            } catch (error) {
              console.error('Error deleting subtask:', error);
              Alert.alert('Error', 'Failed to delete checklist item');
            }
          },
          style: 'destructive',
        },
      ]
    );
  };

  const handleDeleteTask = (task) => {
    if (userRole !== 'faculty') {
      Alert.alert('Permission Denied', 'Only Staff Advisors can delete tasks.');
      return;
    }
    Alert.alert(
      'Delete Task',
      'Are you sure you want to delete this task?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          onPress: async () => {
            try {
              await deleteDoc(doc(db, 'todos', task.deptDoc, task.yearSubcol, task.id));
            } catch (error) {
              console.error('Error deleting task:', error);
              Alert.alert('Error', 'Failed to delete task');
            }
          },
          style: 'destructive',
        },
      ]
    );
  };

  const getFilteredAndSortedTasks = () => {
    let filtered = tasks;

    // Apply filter
    if (filterStatus === 'pending') {
      filtered = filtered.filter(task => !task.completed);
    } else if (filterStatus === 'completed') {
      filtered = filtered.filter(task => task.completed);
    }

    // Apply sort: newest first by createdAt
    const sorted = [...filtered].sort((a, b) => {
      const dateA = a.createdAt?.toMillis ? a.createdAt.toMillis() : 0;
      const dateB = b.createdAt?.toMillis ? b.createdAt.toMillis() : 0;
      return dateB - dateA;
    });

    return sorted;
  };

  const renderTaskItem = ({ item }) => (
    <View
      style={[
        styles.taskItemContainer,
        item.completed && styles.taskItemCompleted,
      ]}
    >
      <TouchableOpacity
        style={styles.taskItem}
        onPress={() => handleToggleTask(item)}
      >
        <View style={styles.taskCheckmark}>
          <Ionicons
            name={item.completed ? 'checkmark-circle' : 'ellipse-outline'}
            size={26}
            color={item.completed ? '#2ecc71' : '#bdc3c7'}
          />
        </View>
        <View style={styles.taskContent}>
          <Text
            style={[
              styles.taskTitle,
              item.completed && styles.taskTitleCompleted,
              userRole === 'rep' && item.lockedByAdvisor && { color: '#95a5a6' }
            ]}
          >
            {item.title} {userRole === 'rep' && item.lockedByAdvisor && <Ionicons name="lock-closed" size={14} color="#bdc3c7" />}
          </Text>
          {/* Sub-tasks Section */}
          {item.subTasks && item.subTasks.length > 0 && (
            <View style={styles.subTasksList}>
              {item.subTasks.map((st, idx) => (
                <View key={idx} style={styles.subTaskItemContainer}>
                  <TouchableOpacity
                    style={styles.subTaskItem}
                    onPress={() => handleToggleSubTask(item, idx)}
                  >
                    <Ionicons
                      name={st.completed ? 'checkmark-circle' : 'ellipse-outline'}
                      size={18}
                      color={st.completed ? '#2ecc71' : '#bdc3c7'}
                    />
                    <Text style={[styles.subTaskText, st.completed && styles.taskTitleCompleted]}>
                      {st.title}
                    </Text>
                  </TouchableOpacity>
                  {userRole === 'faculty' && (
                    <TouchableOpacity
                      style={styles.subTaskDeleteButton}
                      onPress={() => handleDeleteSubTask(item, idx)}
                    >
                      <Ionicons name="trash" size={16} color="#e74c3c" />
                    </TouchableOpacity>
                  )}
                </View>
              ))}
            </View>
          )}
        </View>
      </TouchableOpacity>

      {userRole === 'faculty' && (
        <View style={styles.taskActions}>
          <TouchableOpacity
            style={styles.actionButton}
            onPress={() => handleEditTask(item)}
          >
            <Ionicons name="create-outline" size={20} color="#3498db" />
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.actionButton}
            onPress={() => handleDeleteTask(item)}
          >
            <Ionicons name="trash" size={20} color="#e74c3c" />
          </TouchableOpacity>
        </View>
      )}
    </View>
  );

  const displayTasks = getFilteredAndSortedTasks();
  const pendingCount = tasks.filter(t => !t.completed).length;
  const completedCount = tasks.filter(t => t.completed).length;

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.todoHeader}>
        <View style={styles.todoHeaderTop}>
          <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backButton}>
            <Ionicons name="chevron-back" size={24} color="#fff" />
            <Text style={styles.backText}>Back</Text>
          </TouchableOpacity>
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <View style={styles.todoHeaderIcons}>
              <Ionicons name="people" size={20} color="#fff" />
              <Text style={styles.todoCountText}>{tasks.length}</Text>
            </View>
            {userRole === 'faculty' && (
              <TouchableOpacity
                onPress={() => {
                  setNewTaskTitle('');
                  setNewSubTasks([]);
                  setSubTaskInput('');
                  setShowAddModal(true);
                }}
                style={{ marginLeft: 15 }}
              >
                <Ionicons name="add-circle" size={32} color="#fff" />
              </TouchableOpacity>
            )}
          </View>
        </View>
        <Text style={styles.todoHeaderText}>Todo List</Text>
        {userRole === 'rep' && advisorName && (
          <Text style={{ color: 'rgba(255,255,255,0.7)', fontSize: 12, marginTop: 4 }}>
            Advisor: {advisorName} ({advisorJoiningYear})
          </Text>
        )}
      </View>

      {loading ? (
        <View style={styles.centerContainer}>
          <ActivityIndicator size="large" color="#f39c12" />
        </View>
      ) : (
        <>
          <View style={styles.todoListContainer}>
            <View style={styles.statsRowRefined}>
              <Text style={styles.statRefinedText}>{pendingCount} Pending • {completedCount} Done</Text>
            </View>

            {/* Tasks List */}
            <ScrollView contentContainerStyle={styles.scrollContent}>
              {displayTasks.length > 0 ? (
                <FlatList
                  data={displayTasks}
                  renderItem={renderTaskItem}
                  keyExtractor={item => item.id}
                  scrollEnabled={false}
                />
              ) : (
                <View style={styles.emptyState}>
                  <Ionicons name="checkmark-done-circle" size={48} color="#bdc3c7" />
                  <Text style={styles.emptyStateText}>
                    {filterStatus === 'completed'
                      ? 'No completed tasks'
                      : filterStatus === 'pending'
                        ? 'No pending tasks'
                        : userRole === 'rep' && noAdvisor
                          ? 'Your class does not have an assigned Staff Advisor yet.'
                          : userRole === 'faculty' && !advisorJoiningYear
                            ? 'Please enroll as a Staff Advisor in the Portal to manage class tasks.'
                            : 'No tasks yet.'}
                    {hiddenTaskCount > 0 && (
                      <Text style={{ color: '#f39c12', marginTop: 10, fontSize: 12 }}>
                        ({hiddenTaskCount} tasks hidden due to Year mismatch)
                      </Text>
                    )}
                  </Text>
                </View>
              )}
            </ScrollView>
          </View>
        </>
      )}

      {/* Add Task Modal */}
      <Modal
        visible={showAddModal}
        transparent={true}
        animationType="slide"
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Create New Task</Text>
              <TouchableOpacity onPress={() => setShowAddModal(false)}>
                <Ionicons name="close" size={24} color="#2c3e50" />
              </TouchableOpacity>
            </View>

            <TextInput
              style={styles.input}
              placeholder="Task Title (e.g., Collect Internals)"
              value={newTaskTitle}
              onChangeText={setNewTaskTitle}
              placeholderTextColor="#bdc3c7"
            />

            <Text style={styles.inputLabel}>Checklist Items</Text>
            <View style={styles.subTaskInputRow}>
              <TextInput
                style={[styles.input, { flex: 1, marginBottom: 0 }]}
                placeholder="Add sub-task..."
                value={subTaskInput}
                onChangeText={setSubTaskInput}
              />
              <TouchableOpacity style={styles.addSubBtn} onPress={addSubTask}>
                <Ionicons name="add" size={24} color="#fff" />
              </TouchableOpacity>
            </View>

            <ScrollView style={styles.subTaskListDraft}>
              {newSubTasks.map((st, idx) => (
                <View key={idx} style={styles.subTaskItemDraft}>
                  <Ionicons name="ellipse-outline" size={16} color="#bdc3c7" />
                  <Text style={styles.subTaskTextDraft}>{st.title}</Text>
                  <TouchableOpacity onPress={() => removeSubTask(idx)}>
                    <Ionicons name="close-circle" size={20} color="#e74c3c" />
                  </TouchableOpacity>
                </View>
              ))}
            </ScrollView>

            <TouchableOpacity style={styles.submitButton} onPress={handleAddTask}>
              <Text style={styles.submitButtonText}>Create Task</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Edit Task Modal */}
      <Modal
        visible={showEditModal}
        transparent={true}
        animationType="slide"
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Edit Task</Text>
              <TouchableOpacity onPress={() => setShowEditModal(false)}>
                <Ionicons name="close" size={24} color="#2c3e50" />
              </TouchableOpacity>
            </View>

            <TextInput
              style={styles.input}
              placeholder="Task Title"
              value={editTaskTitle}
              onChangeText={setEditTaskTitle}
              placeholderTextColor="#bdc3c7"
            />

            <Text style={styles.inputLabel}>Checklist Items</Text>
            <View style={styles.subTaskInputRow}>
              <TextInput
                style={[styles.input, { flex: 1, marginBottom: 0 }]}
                placeholder="Add checklist item..."
                value={subTaskInput}
                onChangeText={setSubTaskInput}
              />
              <TouchableOpacity style={styles.addSubBtn} onPress={addSubTask}>
                <Ionicons name="add" size={24} color="#fff" />
              </TouchableOpacity>
            </View>

            <ScrollView style={styles.subTaskListDraft}>
              {newSubTasks.map((st, idx) => (
                <View key={idx} style={styles.subTaskItemDraft}>
                  <Ionicons name={st.completed ? "checkmark-circle" : "ellipse-outline"} size={16} color={st.completed ? "#2ecc71" : "#bdc3c7"} />
                  <Text style={[styles.subTaskTextDraft, st.completed && { textDecorationLine: 'line-through', color: '#bdc3c7' }]}>{st.title}</Text>
                  <TouchableOpacity onPress={() => removeSubTask(idx)}>
                    <Ionicons name="close-circle" size={20} color="#e74c3c" />
                  </TouchableOpacity>
                </View>
              ))}
            </ScrollView>

            <TouchableOpacity style={styles.submitButton} onPress={handleUpdateTask}>
              <Text style={styles.submitButtonText}>Save Changes</Text>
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
    backgroundColor: '#0f5f73',
  },
  todoHeader: {
    backgroundColor: '#0f5f73',
    paddingTop: 14,
    paddingBottom: 24,
    paddingHorizontal: 20,
  },
  todoHeaderTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 16,
  },
  backButton: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  backText: {
    color: '#fff',
    fontSize: 16,
    marginLeft: 4,
  },
  todoHeaderIcons: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.1)',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
  },
  todoCountText: {
    color: '#fff',
    marginLeft: 6,
    fontWeight: '700',
  },
  todoHeaderText: {
    fontSize: 28,
    fontWeight: 'bold',
    color: '#fff',
  },
  todoListContainer: {
    flex: 1,
    backgroundColor: '#f8f9fa',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingTop: 20,
    paddingHorizontal: 16,
  },
  statsRowRefined: {
    marginBottom: 16,
    paddingHorizontal: 4,
  },
  statRefinedText: {
    color: '#7f8c8d',
    fontSize: 14,
    fontWeight: '600',
  },
  scrollContent: {
    paddingBottom: 40,
  },
  taskItemContainer: {
    backgroundColor: '#fff',
    borderRadius: 14,
    marginBottom: 12,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 5,
    elevation: 2,
    borderWidth: 1,
    borderColor: '#f0f0f0',
  },
  taskItem: {
    flex: 1,
    flexDirection: 'row',
    padding: 16,
    alignItems: 'flex-start',
  },
  taskCheckmark: {
    marginTop: 2,
    marginRight: 12,
  },
  taskContent: {
    flex: 1,
  },
  taskTitle: {
    fontSize: 16,
    color: '#2c3e50',
    fontWeight: '600',
    lineHeight: 22,
  },
  taskTitleCompleted: {
    textDecorationLine: 'line-through',
    color: '#95a5a6',
  },
  taskItemCompleted: {
    backgroundColor: '#f8f9fa',
  },
  taskActions: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingBottom: 12,
    justifyContent: 'flex-end',
    borderTopWidth: 1,
    borderTopColor: '#f9f9f9',
    marginTop: 4,
    paddingTop: 8,
  },
  actionButton: {
    padding: 8,
    marginLeft: 8,
    backgroundColor: '#f8f9fa',
    borderRadius: 8,
  },
  subTasksList: {
    marginTop: 10,
    borderTopWidth: 1,
    borderTopColor: '#f5f5f5',
    paddingTop: 8,
  },
  subTaskItemContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 6,
  },
  subTaskItem: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
  },
  subTaskText: {
    fontSize: 14,
    color: '#576574',
    marginLeft: 10,
  },
  subTaskDeleteButton: {
    padding: 6,
  },
  emptyState: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 80,
  },
  emptyStateText: {
    fontSize: 15,
    color: '#95a5a6',
    marginTop: 16,
    textAlign: 'center',
    lineHeight: 22,
    paddingHorizontal: 40,
  },
  centerContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'flex-end',
  },
  modalContent: {
    backgroundColor: '#fff',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 24,
    maxHeight: '90%',
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 20,
  },
  modalTitle: {
    fontSize: 20,
    fontWeight: 'bold',
    color: '#2c3e50',
  },
  inputLabel: {
    fontSize: 14,
    fontWeight: '700',
    color: '#34495e',
    marginBottom: 8,
    marginTop: 12,
  },
  input: {
    backgroundColor: '#f8f9fa',
    borderRadius: 12,
    padding: 14,
    fontSize: 15,
    color: '#2c3e50',
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#eee',
  },
  subTaskInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 12,
  },
  addSubBtn: {
    backgroundColor: '#0f5f73',
    width: 48,
    height: 48,
    borderRadius: 12,
    justifyContent: 'center',
    alignItems: 'center',
    marginLeft: 10,
  },
  subTaskListDraft: {
    maxHeight: 200,
    marginBottom: 20,
  },
  subTaskItemDraft: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#f8f9fa',
    padding: 12,
    borderRadius: 10,
    marginBottom: 8,
  },
  subTaskTextDraft: {
    flex: 1,
    fontSize: 14,
    color: '#2c3e50',
    marginLeft: 10,
  },
  submitButton: {
    backgroundColor: '#0f5f73',
    borderRadius: 14,
    padding: 16,
    alignItems: 'center',
    shadowColor: '#0f5f73',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    elevation: 4,
  },
  submitButtonText: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '700',
  },
});

export default TodoListScreen;
