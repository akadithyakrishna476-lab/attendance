import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import { useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where
} from 'firebase/firestore';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { getCurrentAcademicYear } from '../constants/academicYear';
import { auth, db } from '../firebase/firebaseConfig';
import { loadAcademicYear } from '../utils/academicYearManager';
import { standardizeBatch, standardizeDept, standardizeYear, subscribeTimetableSubjects, subscribeToModuleCoverage, syncSubjectsFromTimetable } from '../utils/moduleProgressService';
import { buildStaffAdvisorsArray, getBatchAdvisors, getBatchRepsListener, getTodoCollectionRef, getTodoDocRef, resolveDeptCode } from '../utils/todoHelpers';

const StaffAdvisorScreen = () => {
  const navigation = useNavigation();
  const router = useRouter();
  const { role: paramRole } = useLocalSearchParams();

  // State
  const [loading, setLoading] = useState(true);
  const [userRole, setUserRole] = useState(paramRole || 'faculty');
  const [userData, setUserData] = useState(null);
  const [facultyId, setFacultyId] = useState(null);
  const [isStaffAdvisor, setIsStaffAdvisor] = useState(false);
  const [advisorJoiningYear, setAdvisorJoiningYear] = useState(null);
  const [advisorDept, setAdvisorDept] = useState(null);
  const [advisorList, setAdvisorList] = useState([]); // Added for multiple advisors
  const [activeTab, setActiveTab] = useState('overview');

  // Enrollment State
  const [showPrompt, setShowPrompt] = useState(false);
  const [showNoAdvisorMsg, setShowNoAdvisorMsg] = useState(false);
  const [showYearInput, setShowYearInput] = useState(false);
  const [joiningYear, setJoiningYear] = useState('');

  // Linked Rep Data
  // Linked Reps Data (Auto-Connection)
  const [connectedReps, setConnectedReps] = useState([]);
  const [connectionStatus, setConnectionStatus] = useState('connecting'); // 'connecting' | 'connected' | 'awaiting'
  const [showConnectModal, setShowConnectModal] = useState(false); // Kept for legacy prop compatibility if needed, but unused in logic

  // Tasks State
  const [tasks, setTasks] = useState([]);
  const [showAddTaskModal, setShowAddTaskModal] = useState(false);
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [newTaskDescription, setNewTaskDescription] = useState('');

  // Edit Task State
  const [editingTask, setEditingTask] = useState(null);
  const [showEditTaskModal, setShowEditTaskModal] = useState(false);
  const [editTaskTitle, setEditTaskTitle] = useState('');
  const [editTaskDescription, setEditTaskDescription] = useState('');

  // Sub-tasks State
  const [newSubTasks, setNewSubTasks] = useState([]);
  const [subTaskInput, setSubTaskInput] = useState('');

  // Chat State
  const [messages, setMessages] = useState([]);
  const [inputMessage, setInputMessage] = useState('');
  const flatListRef = useRef(null);
  const isMounted = useRef(true);
  const subscriptionsRef = useRef([]);

  // Module Coverage State
  const [moduleProgressData, setModuleProgressData] = useState([]);
  const [moduleLoading, setModuleLoading] = useState(false);
  const moduleUnsubRef = useRef(null);

  useEffect(() => {
    const init = async () => {
      isMounted.current = true;
      await loadAcademicYear();
      loadUserStatus();
    };
    init();
    return () => { isMounted.current = false; };
  }, []);

  // Refresh connected reps whenever the screen is focused
  useFocusEffect(
    useCallback(() => {
      if (isStaffAdvisor && advisorJoiningYear) {
        const deptCode = userData?.departmentId || userData?.department || userData?.departmentCode || userData?.dept;
        if (deptCode) {
          console.log('[StaffAdvisor] Screen focused - Refreshing connected reps');
          autoConnectReps(advisorJoiningYear, deptCode);
        }
      }
    }, [isStaffAdvisor, advisorJoiningYear, userData])
  );

  const handleSwitchBatch = (assignment) => {
    subscriptionsRef.current.forEach(unsub => unsub && unsub());
    subscriptionsRef.current = [];

    if (assignment.joiningYear === advisorJoiningYear && assignment.departmentId === advisorDept) return;

    setLoading(true);
    setAdvisorJoiningYear(assignment.joiningYear);
    setAdvisorDept(assignment.departmentId);

    // Refresh connections and tasks for the new batch
    autoConnectReps(assignment.joiningYear, assignment.departmentId);
    setupRealtimeSubscriptions(auth.currentUser?.uid, `year_${assignment.joiningYear}`, assignment.departmentId);

    setLoading(false);
  };

  const loadUserStatus = async () => {
    try {
      const user = auth.currentUser;
      if (!user) {
        if (isMounted.current) setLoading(false);
        return;
      }

      // Check if faculty
      const facultyRef = doc(db, 'faculty', user.uid);
      const staffAdvisorRef = doc(db, 'staffAdvisors', user.uid);
      const [facultySnap, staffAdvisorSnap] = await Promise.all([
        getDoc(facultyRef),
        getDoc(staffAdvisorRef)
      ]);

      if (!isMounted.current) return;

      if (facultySnap.exists()) {
        const data = facultySnap.data();
        setUserData(data);
        setUserRole('faculty');
        setFacultyId(user.uid);

        // Query all assignments for this facultyUID — search both field names
        const saRef = collection(db, 'staffAdvisors');
        const [snapByAdvisorId, snapByFacultyId] = await Promise.all([
          getDocs(query(saRef, where('advisorId', '==', user.uid))),
          getDocs(query(saRef, where('facultyId', '==', user.uid)))
        ]);

        if (!isMounted.current) return;

        // Merge and deduplicate by doc ID
        const seenIds = new Set();
        const mergedDocs = [];
        [snapByAdvisorId, snapByFacultyId].forEach(snap => {
          snap.forEach(d => {
            if (!seenIds.has(d.id)) { seenIds.add(d.id); mergedDocs.push(d); }
          });
        });

        // Also check the single-doc pattern: doc ID === user.uid
        if (!seenIds.has(user.uid)) {
          try {
            const selfDoc = await getDoc(doc(db, 'staffAdvisors', user.uid));
            if (selfDoc.exists()) { mergedDocs.push(selfDoc); seenIds.add(user.uid); }
          } catch (e) { /* ignore */ }
        }

        const assignments = [];
        mergedDocs.forEach(snapDoc => {
          const adData = snapDoc.data();
          const deptCode = resolveDeptCode(
            adData.departmentId || adData.department || adData.departmentName || data?.departmentId || data?.department || 'UNKNOWN',
            adData.departmentName || data?.departmentName || ''
          );
          const rawYear = adData.joiningYear || adData.year || adData.advisorJoiningYear || '';
          const joiningYear = rawYear.toString().replace(/[^0-9]/g, '');

          if (joiningYear && deptCode) {
            assignments.push({
              id: snapDoc.id,
              joiningYear,
              departmentId: deptCode,
              advisorName: adData.advisorName || data?.name || 'Staff Advisor'
            });
          }
        });

        if (assignments.length > 0) {
          setIsStaffAdvisor(true);
          setAdvisorList(assignments);

          // Auto-select first batch on load
          const first = assignments[0];
          setAdvisorJoiningYear(first.joiningYear);
          setAdvisorDept(first.departmentId);

          // Subscriptions for the first batch
          autoConnectReps(first.joiningYear, first.departmentId);
          setupRealtimeSubscriptions(user.uid, `year_${first.joiningYear}`, first.departmentId);
        } else if (data.isStaffAdvisor) {
          // Fallback legacy logic (Runtime matching only, NO setDoc)
          const rawYear = data.advisorJoiningYear || data.joiningYear || '';
          const joiningYear = rawYear.toString().replace(/[^0-9]/g, '');
          const deptCode = resolveDeptCode(data.departmentId || data.department || 'UNKNOWN', data.departmentName || '');

          if (joiningYear && deptCode) {
            setIsStaffAdvisor(true);
            setAdvisorJoiningYear(joiningYear);
            setAdvisorDept(deptCode);
            setAdvisorList([{
              id: 'profile_fallback',
              joiningYear,
              departmentId: deptCode,
              advisorName: data.name || 'Staff Advisor'
            }]);

            if (isMounted.current) {
              autoConnectReps(joiningYear, deptCode);
              setupRealtimeSubscriptions(user.uid, `year_${joiningYear}`, deptCode);
            }
          }
        } else {
          setShowPrompt(true);
        }
      } else {
        // Check if Rep (in users collection)
        const userRef = doc(db, 'users', user.uid);
        const userSnap = await getDoc(userRef);
        if (userSnap.exists() && isMounted.current) {
          const data = userSnap.data();
          if (!data.isRepresentative) {
            Alert.alert('Access Denied', 'Only Class Representatives can access this portal.');
            return;
          }
          setUserData(data);
          setUserRole('rep');

          const joiningYear = data.joiningYear;
          const dept = data.department || data.departmentCode || data.departmentId;

          if (!joiningYear || !dept) {
            Alert.alert('Configuration Issue', 'Your profile is missing department or joining year information.');
            return;
          }

          const advisors = await getBatchAdvisors(joiningYear, dept, dept);
          if (advisors.length > 0 && isMounted.current) {
            const firstAdvisorId = advisors[0].id;
            const allNames = advisors.map(a => a.name).join(', ');

            setFacultyId(firstAdvisorId);
            setIsStaffAdvisor(true);
            setAdvisorJoiningYear(joiningYear);
            setAdvisorList(advisors);

            setupRealtimeSubscriptions(firstAdvisorId, joiningYear, dept);
            setConnectedReps([{ id: user.uid, name: data.name, joiningYear: data.joiningYear }]);
            setUserData(prev => ({ ...prev, advisorName: allNames }));
          }
        }
      }
    } catch (error) {
      console.error('Error loading user status:', error);
    } finally {
      if (isMounted.current) setLoading(false);
    }
  };



  const buildYearId = (rawYear) => {
    if (!rawYear) return null;
    const str = rawYear.toString().trim();
    if (!str) return null;
    return str.startsWith('year_') ? str : `year_${str}`;
  };

  const ensureYearDocument = async ({ departmentId, yearId, advisorId, advisorName }) => {
    if (!departmentId || !yearId || !advisorId) return;

    const yearRef = doc(db, 'todos', departmentId, 'years', yearId);
    await setDoc(
      yearRef,
      {
        advisorId,
        advisorName: advisorName || 'Staff Advisor',
        departmentId,
        yearId,
        updatedAt: serverTimestamp()
      },
      { merge: true }
    );
  };

  const autoConnectReps = async (year, department) => {
    if (!year) return;
    const yearId = buildYearId(year);
    // Real-time listener handled in setupRealtimeSubscriptions
    setupRealtimeSubscriptions(auth.currentUser?.uid, yearId, department);
  };


  const setupRealtimeSubscriptions = (fId, year, deptParam) => {
    if (!fId || !year) {
      console.warn('Cannot setup subscriptions: missing facultyId or year', { fId, year });
      return () => { };
    }

    // Resolve department code
    const deptName = userData?.departmentName || userData?.deptName || '';
    const resolvedDept = resolveDeptCode(
      deptParam || advisorDept || userData?.departmentId || userData?.department,
      deptName
    );
    const yearStr = (year || '').toString().replace('year_', '');

    console.log('[StaffAdvisor] Subscribing to batch data:', { dept: resolvedDept, year: yearStr });

    // 1. Subscribe to Class Representatives (Dynamic Sync)
    const unsubReps = getBatchRepsListener(resolvedDept, yearStr, (reps) => {
      if (!isMounted.current) return;
      console.log(`[StaffAdvisor] Sync: Found ${reps.length} active reps for batch ${yearStr}`);
      setConnectedReps(reps);
      setConnectionStatus(reps.length > 0 ? 'connected' : 'awaiting');
    });

    // 2. Subscribe to Tasks using the new collection structure
    const todoCollectionRef = getTodoCollectionRef(resolvedDept, yearStr);
    if (!todoCollectionRef) {
      console.error('[StaffAdvisor] Failed to create todo collection reference');
      return () => { unsubReps(); };
    }

    // Clear existing subs
    subscriptionsRef.current.forEach(unsub => unsub && unsub());
    subscriptionsRef.current = [];

    const unsubTasks = onSnapshot(todoCollectionRef, (snap) => {
      if (!isMounted.current) return;
      const tasksList = snap.docs.map(doc => ({
        id: doc.id,
        ...doc.data()
      })).sort((a, b) => {
        const tA = a.createdAt?.toMillis ? a.createdAt.toMillis() : 0;
        const tB = b.createdAt?.toMillis ? b.createdAt.toMillis() : 0;
        return tB - tA;
      });
      console.log(`[StaffAdvisor] Loaded ${tasksList.length} todos from todo/${resolvedDept}/${yearStr}`);
      setTasks(tasksList);
    }, (error) => {
      console.error('[StaffAdvisor] Tasks subscription error:', error);
    });

    // 3. Subscribe to Chat
    const chatQuery = query(
      collection(db, 'staffAdvisorChats'),
      where('department', '==', resolvedDept),
      where('advisorJoiningYear', '==', yearStr),
      orderBy('timestamp', 'desc'),
      limit(50)
    );

    const unsubChat = onSnapshot(chatQuery, (snap) => {
      if (!isMounted.current) return;
      const chatList = snap.docs.map(doc => ({ id: doc.id, ...doc.data() }));
      chatList.reverse();
      setMessages(chatList);
    }, (error) => {
      console.error('[StaffAdvisor] Chat subscription error:', error);
    });

    subscriptionsRef.current = [unsubReps, unsubTasks, unsubChat];

    return () => {
      unsubReps();
      unsubTasks();
      unsubChat();
    };
  };

  const handleEnrollConfirm = async () => {
    if (!joiningYear || joiningYear.length !== 4 || isNaN(joiningYear)) {
      Alert.alert('Error', 'Please enter a valid 4-digit joining year');
      return;
    }

    try {
      setLoading(true);
      const user = auth.currentUser;
      const facultyRef = doc(db, 'faculty', user.uid);

      const deptCode = userData?.departmentId || userData?.department || userData?.departmentCode || userData?.departmentName || 'UNKNOWN';
      const deptName = userData?.departmentName || deptCode;

      // Update FACULTY document directly
      const updateData = {
        isStaffAdvisor: true,
        advisorJoiningYear: joiningYear.toString(), // Standardize field name
        departmentId: deptCode,
        departmentName: deptName,
        updatedAt: serverTimestamp()
      };

      await updateDoc(facultyRef, updateData);

      const yearId = buildYearId(joiningYear);
      const staffAdvisorRef = doc(db, 'staffAdvisors', user.uid);
      await setDoc(
        staffAdvisorRef,
        {
          advisorId: user.uid,
          advisorName: userData?.name || userData?.facultyName || 'Staff Advisor',
          departmentId: resolveDeptCode(deptCode),
          departmentName: deptName,
          joiningYear: joiningYear.toString(),
          yearId: yearId,
          isStaffAdvisor: true,
          updatedAt: serverTimestamp()
        },
        { merge: true }
      );

      await ensureYearDocument({
        departmentId: resolveDeptCode(deptCode, deptName),
        yearId,
        advisorId: user.uid,
        advisorName: userData?.name || userData?.facultyName
      });

      setIsStaffAdvisor(true);
      setAdvisorJoiningYear(joiningYear);
      setShowYearInput(false);
      setFacultyId(user.uid);

      autoConnectReps(joiningYear, deptCode);
      setupRealtimeSubscriptions(user.uid, yearId, resolveDeptCode(deptCode, deptName));

      Alert.alert('Success', `You are now connected as Staff Advisor for the ${joiningYear} batch.`);
    } catch (error) {
      console.error('Enrollment error:', error);
      Alert.alert('Error', 'Failed to confirm enrollment');
    } finally {
      setLoading(false);
    }
  };

  const handleAddTask = async () => {
    if (!newTaskTitle.trim()) {
      Alert.alert('Error', 'Task title is required');
      return;
    }

    try {
      const resolvedDept = resolveDeptCode(advisorDept || userData?.departmentId || userData?.department, userData?.departmentName || userData?.department || '');
      const yearStr = advisorJoiningYear?.toString();

      if (!resolvedDept || !yearStr) {
        Alert.alert('Configuration Error', 'Department or year information is missing.');
        return;
      }

      const todoCollectionRef = getTodoCollectionRef(resolvedDept, yearStr);
      if (!todoCollectionRef) {
        Alert.alert('Error', 'Failed to create todo collection reference.');
        return;
      }

      // Build staff advisors array
      const staffAdvisors = buildStaffAdvisorsArray(userData, auth.currentUser?.uid);

      console.log(`[StaffAdvisor] Creating task in collection: todo/${resolvedDept}/${yearStr}`);

      await addDoc(todoCollectionRef, {
        title: newTaskTitle.trim(),
        subTasks: newSubTasks,
        status: 'pending',
        department: resolvedDept,
        joiningYear: yearStr,
        createdByFacultyId: auth.currentUser?.uid,
        createdByFacultyName: userData?.name || userData?.facultyName || 'Staff Advisor',
        staffAdvisors: staffAdvisors,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });

      setNewTaskTitle('');
      setNewSubTasks([]);
      setSubTaskInput('');
      setShowAddTaskModal(false);
      Alert.alert('Success', 'Task created successfully');
    } catch (error) {
      console.error('Error adding task:', error);
      Alert.alert('Error', 'Failed to add task: ' + error.message);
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
    setShowEditTaskModal(true);
  };

  const handleUpdateTask = async () => {
    if (!editTaskTitle.trim()) {
      Alert.alert('Error', 'Task title is required');
      return;
    }

    try {
      const resolvedDept = resolveDeptCode(editingTask.department || advisorDept || userData?.departmentId, userData?.departmentName || userData?.department || '');
      const yearStr = (editingTask.joiningYear || advisorJoiningYear)?.toString();

      const taskRef = getTodoDocRef(resolvedDept, yearStr, editingTask.id);
      if (!taskRef) {
        Alert.alert('Error', 'Unable to determine collection for update');
        return;
      }

      await updateDoc(taskRef, {
        title: editTaskTitle.trim(),
        subTasks: newSubTasks,
        updatedAt: serverTimestamp()
      });

      setShowEditTaskModal(false);
      setEditingTask(null);
      setNewSubTasks([]);
      setSubTaskInput('');
      Alert.alert('Success', 'Task updated successfully');
    } catch (error) {
      console.error('Error updating task:', error);
      Alert.alert('Error', 'Failed to update task: ' + error.message);
    }
  };

  const handleDeleteTask = (task) => {
    if (userRole !== 'faculty') {
      Alert.alert('Permission Denied', 'Only Staff Advisors can delete tasks.');
      return;
    }

    Alert.alert(
      'Delete Task',
      'This action will permanently delete this task for all students and staff advisors. This action cannot be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          onPress: async () => {
            try {
              const resolvedDept = resolveDeptCode(task.department || advisorDept || userData?.departmentId, userData?.departmentName || userData?.department || '');
              const yearStr = (task.joiningYear || advisorJoiningYear)?.toString();

              const taskRef = getTodoDocRef(resolvedDept, yearStr, task.id);
              if (!taskRef) {
                Alert.alert('Error', 'Unable to determine collection for deletion');
                return;
              }

              await deleteDoc(taskRef);
              console.log(`[StaffAdvisor] Deleted task from todo/${resolvedDept}/${yearStr}`);
            } catch (error) {
              console.error('Error deleting task:', error);
              Alert.alert('Error', 'Failed to delete task: ' + error.message);
            }
          },
          style: 'destructive'
        }
      ]
    );
  };

  const handleToggleTaskStatus = async (task) => {
    // Permission check for Class Reps: Cannot untick if completed by faculty
    if (userRole === 'rep' && task.status === 'completed' && task.completedBy === 'faculty') {
      Alert.alert(
        'Task Locked',
        'This task has been marked as completed by your Staff Advisor and cannot be changed.'
      );
      return;
    }

    try {
      const resolvedDept = resolveDeptCode(task.department || advisorDept || userData?.departmentId, userData?.departmentName || userData?.department || '');
      const yearStr = (task.joiningYear || advisorJoiningYear)?.toString();

      const taskRef = getTodoDocRef(resolvedDept, yearStr, task.id);
      if (!taskRef) {
        console.error('[StaffAdvisor] Unable to determine collection for toggle');
        return;
      }

      const newStatus = task.status === 'completed' ? 'pending' : 'completed';

      // Update all subtasks to match task status
      const updatedSubTasks = task.subTasks
        ? task.subTasks.map((st) => ({
          ...st,
          completed: newStatus === 'completed' ? true : st.completed,
          completedBy: newStatus === 'completed'
            ? (st.completedBy || userRole)
            : (st.completedBy === 'faculty' && userRole === 'rep' ? 'faculty' : null)
        }))
        : [];

      await updateDoc(taskRef, {
        status: newStatus,
        subTasks: updatedSubTasks,
        completedBy: newStatus === 'completed' ? userRole : null,
        completedAt: newStatus === 'completed' ? serverTimestamp() : null,
        updatedAt: serverTimestamp()
      });
    } catch (error) {
      console.error('Error toggling task:', error);
    }
  };

  const handleToggleSubTask = async (task, subTaskIndex) => {
    const subTask = task.subTasks[subTaskIndex];

    // Permission check for Class Reps: Cannot untick if subtask marked by faculty
    if (userRole === 'rep' && subTask.completed && subTask.completedBy === 'faculty') {
      Alert.alert(
        'Item Locked',
        'This item has been marked as completed by your Staff Advisor and cannot be changed.'
      );
      return;
    }

    try {
      const resolvedDept = resolveDeptCode(task.department || advisorDept || userData?.departmentId);
      const yearStr = (task.joiningYear || advisorJoiningYear)?.toString();

      const taskRef = getTodoDocRef(resolvedDept, yearStr, task.id);
      if (!taskRef) {
        console.error('[StaffAdvisor] Unable to determine collection for subtask toggle');
        return;
      }

      const updatedSubTasks = [...(task.subTasks || [])];
      const nextCompleted = !updatedSubTasks[subTaskIndex].completed;

      updatedSubTasks[subTaskIndex] = {
        ...updatedSubTasks[subTaskIndex],
        completed: nextCompleted,
        completedBy: nextCompleted ? userRole : null,
      };

      await updateDoc(taskRef, {
        subTasks: updatedSubTasks,
        updatedAt: serverTimestamp()
      });
    } catch (error) {
      console.error('Error toggling subtask:', error);
    }
  };

  const handleSendMessage = async () => {
    if (!inputMessage.trim()) return;

    try {
      const resolvedDept = resolveDeptCode(
        advisorDept || userData?.departmentId || userData?.department,
        userData?.departmentName || userData?.deptName || ''
      );

      await addDoc(collection(db, 'staffAdvisorChats'), {
        facultyId: facultyId, // Kept for reference of sender
        department: resolvedDept, // Added for shared visibility
        advisorJoiningYear: advisorJoiningYear,
        sender: userRole,
        senderName: userData.name,
        message: inputMessage.trim(),
        timestamp: serverTimestamp()
      });
      setInputMessage('');
    } catch (error) {
      console.error('Error sending message:', error);
    }
  };

  const renderOverviewTab = () => (
    <View style={styles.tabContent}>
      {advisorList.length > 1 && (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Switch Assigned Batch</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: 10 }}>
            {advisorList.map((ad, idx) => (
              <TouchableOpacity
                key={idx}
                onPress={() => handleSwitchBatch(ad)}
                style={[
                  styles.batchTab,
                  advisorJoiningYear === ad.joiningYear && advisorDept === ad.departmentId && styles.activeBatchTab
                ]}
              >
                <Text style={[
                  styles.batchTabText,
                  advisorJoiningYear === ad.joiningYear && advisorDept === ad.departmentId && styles.activeBatchTabText
                ]}>
                  {ad.joiningYear} - {ad.departmentId.toUpperCase()}
                </Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        </View>
      )}

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Advisor Information</Text>
        <View style={styles.infoRow}>
          <Text style={styles.label}>Active Batch:</Text>
          <Text style={styles.value}>{advisorJoiningYear}</Text>
        </View>
        <View style={styles.infoRow}>
          <Text style={styles.label}>Active Department:</Text>
          <Text style={styles.value}>{(advisorDept || 'N/A').toUpperCase()}</Text>
        </View>
        <View style={styles.infoRow}>
          <Text style={styles.label}>{userRole === 'faculty' ? 'Connected Rep:' : 'Staff Advisor:'}</Text>
          <View style={{ flex: 1, alignItems: 'flex-end' }}>
            {userRole === 'faculty' ? (
              connectedReps.length > 0 ? (
                <View>
                  {/* Use a combination of normalized name and email for foolproof deduplication */}
                  {Array.from(new Map(connectedReps.map(item => {
                    const name = (item.repName || item.name || '').toLowerCase().trim();
                    const email = (item.email || '').toLowerCase().trim();
                    const key = email ? `${name}_${email}` : name;
                    return [key, item];
                  })).values()).map((rep, idx) => {
                    // Logic to hide internal Alphanumeric IDs
                    const deptDisplay = (rep.departmentName && rep.departmentName.length > 5)
                      ? rep.departmentName
                      : (rep.departmentId && rep.departmentId.length < 10) ? rep.departmentId : '';

                    return (
                      <View key={idx} style={{ alignItems: 'flex-end', marginTop: idx > 0 ? 12 : 0, paddingBottom: 8, borderBottomWidth: idx < connectedReps.length - 1 ? 0.5 : 0, borderBottomColor: '#eee' }}>
                        <Text style={[styles.value, { fontWeight: '700', fontSize: 15 }]}>{rep.repName || rep.name}</Text>
                        <Text style={[styles.label, { fontSize: 13, marginTop: 4, color: '#555' }]}>
                          {rep.joiningYear} Batch {deptDisplay ? `• ${deptDisplay.toUpperCase()}` : ''}
                        </Text>
                      </View>
                    );
                  })}
                </View>
              ) : (
                <Text style={[styles.value, { color: connectionStatus === 'connecting' ? '#f39c12' : '#e74c3c' }]}>
                  {connectionStatus === 'connecting' ? 'Searching...' : 'No reps linked'}
                </Text>
              )
            ) : (
              <Text style={styles.value}>{userData?.advisorName || 'Staff Advisor'}</Text>
            )}
          </View>
        </View>
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Quick Stats</Text>
        <View style={styles.statGrid}>
          <View style={styles.statItem}>
            <Text style={styles.statNumber}>{tasks.length}</Text>
            <Text style={styles.statLabel}>Total Tasks</Text>
          </View>
          <View style={styles.statItem}>
            <Text style={[styles.statNumber, styles.statGood]}>
              {tasks.filter(t => t.status === 'completed').length}
            </Text>
            <Text style={styles.statLabel}>Completed</Text>
          </View>
          <View style={styles.statItem}>
            <Text style={[styles.statNumber, styles.statWarning]}>
              {tasks.filter(t => t.status === 'pending').length}
            </Text>
            <Text style={styles.statLabel}>Pending</Text>
          </View>
        </View>
      </View>
    </View>
  );

  const renderTasksTab = () => (
    <View style={{ flex: 1 }}>
      <View style={styles.todoHeader}>
        <View style={styles.todoHeaderTop}>
          <TouchableOpacity onPress={() => setActiveTab('overview')} style={styles.backButton}>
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
                onPress={() => setShowAddTaskModal(true)}
                style={{ marginLeft: 15 }}
              >
                <Ionicons name="add-circle" size={32} color="#fff" />
              </TouchableOpacity>
            )}
          </View>
        </View>
        <Text style={styles.todoHeaderText}>To-Do Tasks</Text>
      </View>

      <View style={styles.todoListContainer}>
        <ScrollView>
          {tasks.length > 0 ? (
            tasks.map((item) => (
              <View key={item.id} style={[styles.taskItemContainer, item.status === 'completed' && styles.taskItemCompleted]}>
                <TouchableOpacity
                  style={styles.taskItem}
                  onPress={() => handleToggleTaskStatus(item)}
                >
                  <View style={styles.taskCheckmark}>
                    <Ionicons
                      name={item.status === 'completed' ? 'checkmark-circle' : 'ellipse-outline'}
                      size={26}
                      color={item.status === 'completed' ? '#2ecc71' : '#bdc3c7'}
                      style={(userRole === 'rep' && item.status === 'completed' && item.completedBy === 'faculty') ? { opacity: 0.6 } : {}}
                    />
                  </View>
                  <View style={styles.taskInfo}>
                    <Text style={[
                      styles.taskTitle,
                      item.status === 'completed' && styles.taskTitleCompleted,
                      (userRole === 'rep' && item.status === 'completed' && item.completedBy === 'faculty') && { color: '#95a5a6' }
                    ]}>
                      {item.title} {(userRole === 'rep' && item.status === 'completed' && item.completedBy === 'faculty') && <Ionicons name="lock-closed" size={14} color="#bdc3c7" />}
                    </Text>
                  </View>
                </TouchableOpacity>

                {/* Sub-tasks Section - Outside main touch area */}
                {item.subTasks && Array.isArray(item.subTasks) && item.subTasks.length > 0 && (
                  <View style={styles.subTasksList}>
                    {item.subTasks.map((st, idx) => (
                      <View key={`${item.id}-st-${idx}`} style={styles.subTaskItemContainer}>
                        <TouchableOpacity
                          style={styles.subTaskItem}
                          onPress={() => handleToggleSubTask(item, idx)}
                        >
                          <View style={styles.subTaskHierarchy}>
                            <Text style={styles.hierarchySymbol}>└─</Text>
                          </View>
                          <Ionicons
                            name={st.completed ? 'checkmark-circle' : 'ellipse-outline'}
                            size={18}
                            color={st.completed ? '#2ecc71' : '#7f8c8d'}
                            style={(userRole === 'rep' && st.completed && st.completedBy === 'faculty') ? { opacity: 0.6 } : {}}
                          />
                          <View style={{ flex: 1, marginLeft: 10 }}>
                            <Text style={[
                              styles.subTaskText,
                              st.completed && styles.taskTitleCompleted,
                              (userRole === 'rep' && st.completed && st.completedBy === 'faculty') && { color: '#95a5a6' }
                            ]}>
                              {st.title} {(userRole === 'rep' && st.completed && st.completedBy === 'faculty') && <Ionicons name="lock-closed" size={12} color="#bdc3c7" />}
                            </Text>
                          </View>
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

                {userRole === 'faculty' && (
                  <View style={styles.taskActions}>
                    <TouchableOpacity
                      style={styles.actionButton}
                      onPress={() => handleEditTask(item)}
                    >
                      <Ionicons name="create-outline" size={18} color="#3498db" />
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.actionButton}
                      onPress={() => handleDeleteTask(item)}
                    >
                      <Ionicons name="trash-outline" size={18} color="#e74c3c" />
                    </TouchableOpacity>
                  </View>
                )}
              </View>
            ))
          ) : (
            <View style={{ alignItems: 'center', marginTop: 50 }}>
              <Ionicons name="clipboard-outline" size={48} color="#bdc3c7" />
              <Text style={{ color: '#95a5a6', marginTop: 10 }}>No tasks found for this class.</Text>
            </View>
          )}
        </ScrollView>
      </View>
    </View>
  );


  const renderCommunicationTab = () => (
    <View style={[styles.tabContent, { height: 400 }]}>
      <FlatList
        ref={flatListRef}
        data={messages}
        renderItem={({ item }) => (
          <View style={[
            styles.messageContainer,
            item.sender === userRole ? styles.messageRight : styles.messageLeft
          ]}>
            <View style={[
              styles.messageBubble,
              item.sender === userRole ? styles.bubbleRight : styles.bubbleLeft
            ]}>
              <Text style={[styles.senderName, item.sender === userRole && { color: '#eee' }]}>
                {item.sender === userRole ? 'You' : item.senderName}
              </Text>
              <Text style={[styles.messageText, item.sender === userRole && { color: '#fff' }]}>
                {item.message}
              </Text>
            </View>
          </View>
        )}
        keyExtractor={item => item.id}
        onContentSizeChange={() => flatListRef.current?.scrollToEnd()}
      />
      <View style={styles.inputBar}>
        <TextInput
          style={styles.chatInput}
          placeholder="Type a message..."
          value={inputMessage}
          onChangeText={setInputMessage}
        />
        <TouchableOpacity style={styles.sendButtonChat} onPress={handleSendMessage}>
          <Ionicons name="send" size={20} color="#ffffff" />
        </TouchableOpacity>
      </View>
    </View>
  );

  // Subscribe to module progress when Modules tab is selected
  useEffect(() => {
    let timetableUnsub = null;
    let progressUnsub = null;

    if (activeTab !== 'modules' || !advisorDept || !advisorJoiningYear) {
      if (moduleUnsubRef.current) {
        moduleUnsubRef.current();
        moduleUnsubRef.current = null;
      }
      setModuleProgressData([]);
      return;
    }

    setModuleLoading(true);
    const deptCode = standardizeDept(resolveDeptCode(advisorDept, userData?.departmentName || ''));
    const batch = standardizeBatch(advisorJoiningYear);
    const semester = '_default'; // StaffAdvisor shows all; can be refined later

    // Calculate current year level for timetable sync
    const currentAcademicYear = getCurrentAcademicYear();
    const level = (currentAcademicYear - parseInt(advisorJoiningYear)) + 1;
    const advisorYear = standardizeYear(level);

    console.log(`[StaffAdvisor] Syncing Module Coverage for Dept=${deptCode}, Year=${advisorYear}, Batch=${batch}`);

    // 1. Subscribe to timetable subjects
    timetableUnsub = subscribeTimetableSubjects(deptCode, advisorYear, null, batch, null, async (subjects) => {
      if (!isMounted.current) return;

      // Auto-create moduleCoverage docs for new subjects
      await syncSubjectsFromTimetable(deptCode, advisorYear, batch, semester, subjects);

      // 2. Subscribe to module coverage
      if (progressUnsub) progressUnsub();

      progressUnsub = subscribeToModuleCoverage(deptCode, advisorYear, batch, semester, (pData) => {
        if (!isMounted.current) return;

        // Match coverage data with timetable subjects
        const combined = subjects.map(sub => {
          const prog = pData.find(p => p.id === sub.id) || {};
          return {
            ...sub,
            ...prog,
            completedCount: prog.completedCount || 0,
          };
        });

        setModuleProgressData(combined);
        setModuleLoading(false);
      });
    });

    moduleUnsubRef.current = () => {
      if (timetableUnsub) timetableUnsub();
      if (progressUnsub) progressUnsub();
    };

    return () => {
      if (moduleUnsubRef.current) {
        moduleUnsubRef.current();
        moduleUnsubRef.current = null;
      }
    };
  }, [activeTab, advisorDept, advisorJoiningYear]);

  const renderModulesTab = () => {
    const BAR_MAX_HEIGHT = 140;
    const BAR_COLORS = ['#8e44ad', '#2980b9', '#27ae60', '#e67e22', '#e74c3c', '#16a085', '#f39c12', '#c0392b'];

    if (moduleLoading) {
      return (
        <View style={styles.tabContent}>
          <View style={styles.card}>
            <View style={{ alignItems: 'center', paddingVertical: 30 }}>
              <ActivityIndicator size="large" color="#8e44ad" />
              <Text style={{ fontSize: 14, color: '#7f8c8d', marginTop: 12 }}>Syncing module coverage...</Text>
            </View>
          </View>
        </View>
      );
    }

    if (moduleProgressData.length === 0) {
      return (
        <View style={styles.tabContent}>
          <View style={styles.card}>
            <View style={{ alignItems: 'center', paddingVertical: 30 }}>
              <Ionicons name="book-outline" size={48} color="#bdc3c7" />
              <Text style={{ fontSize: 16, color: '#7f8c8d', marginTop: 12, fontWeight: '600' }}>
                No Active Subjects
              </Text>
              <Text style={{ fontSize: 13, color: '#bdc3c7', marginTop: 4, textAlign: 'center' }}>
                Subjects will appear here once they are added to the class timetable.
              </Text>
            </View>
          </View>
        </View>
      );
    }

    const totalModules = moduleProgressData.length * 5;
    const totalCompleted = moduleProgressData.reduce((sum, s) => sum + (s.completedCount || 0), 0);
    const overallPct = totalModules > 0 ? Math.round((totalCompleted / totalModules) * 100) : 0;

    return (
      <View style={styles.tabContent}>
        {/* Overall Summary */}
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Overall Coverage</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 8 }}>
            <View style={{ flex: 1 }}>
              <View style={{ height: 8, backgroundColor: '#ede7f6', borderRadius: 4, overflow: 'hidden' }}>
                <View style={{ height: 8, backgroundColor: '#8e44ad', borderRadius: 4, width: `${overallPct}%` }} />
              </View>
            </View>
            <Text style={{ fontSize: 16, fontWeight: '700', color: '#8e44ad', marginLeft: 12 }}>
              {overallPct}%
            </Text>
          </View>
          <Text style={{ fontSize: 12, color: '#95a5a6', marginTop: 6 }}>
            {totalCompleted} of {totalModules} modules completed across {moduleProgressData.length} active subjects
          </Text>
        </View>

        {/* Bar Chart */}
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Module Completion by Subject</Text>
          <View style={{ flexDirection: 'row', marginTop: 16 }}>
            <View style={{ width: 20, height: BAR_MAX_HEIGHT, justifyContent: 'space-between', alignItems: 'flex-end', marginRight: 6 }}>
              {[5, 4, 3, 2, 1, 0].map(v => (
                <Text key={v} style={{ fontSize: 10, color: '#95a5a6' }}>{v}</Text>
              ))}
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ alignItems: 'flex-end' }}>
              {moduleProgressData.map((subject, idx) => {
                const count = subject.completedCount || 0;
                const barH = Math.max(4, (count / 5) * BAR_MAX_HEIGHT);
                const color = BAR_COLORS[idx % BAR_COLORS.length];
                const displayName = subject.subjectShortName || (subject.subjectName || '').substring(0, 6) || subject.id.substring(0, 6);
                return (
                  <View key={subject.id} style={{ alignItems: 'center', marginHorizontal: 6, width: 44 }}>
                    <Text style={{ fontSize: 11, fontWeight: '700', color, marginBottom: 4 }}>{count}</Text>
                    <View style={{ width: 30, height: barH, backgroundColor: color, borderRadius: 6, minHeight: 4 }} />
                    <Text style={{ fontSize: 9, color: '#7f8c8d', marginTop: 6, textAlign: 'center' }} numberOfLines={1}>{displayName}</Text>
                  </View>
                );
              })}
            </ScrollView>
          </View>
          <View style={{ height: 1, backgroundColor: '#ecf0f1', marginTop: 2, marginLeft: 26 }} />
        </View>

        {/* Subject Detail Cards */}
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Subject Details</Text>
          {moduleProgressData.map((subject, idx) => {
            const count = subject.completedCount || 0;
            const pct = Math.round((count / 5) * 100);
            return (
              <View key={subject.id} style={{ paddingVertical: 12, borderBottomWidth: idx < moduleProgressData.length - 1 ? 1 : 0, borderBottomColor: '#f0f0f0' }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontSize: 14, fontWeight: '600', color: '#2c3e50' }}>{subject.subjectName || subject.id}</Text>
                    {subject.subjectCode ? <Text style={{ fontSize: 11, color: '#9b59b6', marginTop: 1 }}>{subject.subjectCode}</Text> : null}
                  </View>
                  <Text style={{ fontSize: 14, fontWeight: '700', color: '#8e44ad' }}>{count}/5</Text>
                </View>
                <View style={{ flexDirection: 'row', marginTop: 8 }}>
                  {[1, 2, 3, 4, 5].map(m => {
                    const done = subject[`module${m}`] === true;
                    return (
                      <View key={m} style={{ width: 28, height: 28, borderRadius: 6, backgroundColor: done ? '#8e44ad' : '#ede7f6', justifyContent: 'center', alignItems: 'center', marginRight: 6 }}>
                        <Text style={{ fontSize: 10, fontWeight: '700', color: done ? '#fff' : '#bbb' }}>M{m}</Text>
                      </View>
                    );
                  })}
                </View>
              </View>
            );
          })}
        </View>
      </View>
    );
  };

  if (loading) {
    return (
      <View style={styles.loadingContainer}>
        <ActivityIndicator size="large" color="#9b59b6" />
      </View>
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()}>
          <Ionicons name="chevron-back" size={24} color="#2c3e50" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Staff Advisor Portal</Text>
        <View style={{ width: 24 }} />
      </View>

      {isStaffAdvisor && (
        <>
          <View style={styles.tabBar}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 12 }}>
              {[
                { id: 'overview', label: 'Overview', icon: 'home', enabled: true },
                { id: 'tasks', label: 'To-Do Management', icon: 'list', enabled: true },
                { id: 'modules', label: 'Modules', icon: 'book', enabled: true },
                { id: 'dueList', label: 'Due List', icon: 'card-outline', enabled: true }
              ].map(tab => (
                <TouchableOpacity
                  key={tab.id}
                  style={[
                    styles.tab,
                    activeTab === tab.id && styles.tabActive,
                    !tab.enabled && { opacity: 0.4 }
                  ]}
                  onPress={() => {
                    if (tab.enabled) {
                      if (tab.id === 'dueList') {
                        router.push('/due-list');
                      } else {
                        setActiveTab(tab.id);
                      }
                    } else {
                      Alert.alert('Not Connected', 'Connect with the Class Representative to enable features.');
                    }
                  }}
                >
                  <Ionicons
                    name={tab.icon}
                    size={16}
                    color={activeTab === tab.id ? '#9b59b6' : '#7f8c8d'}
                  />
                  <Text style={[styles.tabLabel, activeTab === tab.id && styles.tabLabelActive]}>
                    {tab.label}
                  </Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          </View>

          <ScrollView contentContainerStyle={styles.scrollContent}>
            {activeTab === 'overview' && renderOverviewTab()}
            {activeTab === 'tasks' && renderTasksTab()}
            {activeTab === 'modules' && renderModulesTab()}
          </ScrollView>
        </>
      )}

      {/* Enrollment Prompt 1 */}
      <Modal visible={showPrompt} transparent animationType="fade">
        <View style={styles.modalOverlay}>
          <View style={styles.enrollModal}>
            <Text style={styles.modalTitle}>Staff Advisor Portal</Text>
            <Text style={styles.modalMessage}>Are you a Staff Advisor?</Text>
            <View style={styles.enrollButtons}>
              <TouchableOpacity
                style={[styles.enrollBtn, styles.btnYes]}
                onPress={() => {
                  setShowPrompt(false);
                  setShowYearInput(true);
                }}
              >
                <Text style={styles.btnTextWhite}>Yes</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.enrollBtn, styles.btnNo]}
                onPress={() => {
                  setShowPrompt(false);
                  setShowNoAdvisorMsg(true);
                }}
              >
                <Text style={styles.btnTextDark}>No</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* No Advisor Message */}
      <Modal visible={showNoAdvisorMsg} transparent animationType="fade">
        <View style={styles.modalOverlay}>
          <View style={styles.enrollModal}>
            <Text style={styles.modalMessage}>
              This section is accessible only to Staff Advisors.{"\n"}
              You may return if you are assigned later.
            </Text>
            <TouchableOpacity
              style={styles.confirmBtn}
              onPress={() => {
                setShowNoAdvisorMsg(false);
                navigation.goBack();
              }}
            >
              <Text style={styles.confirmText}>Close</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Year Input Modal */}
      <Modal visible={showYearInput} transparent animationType="fade">
        <View style={styles.modalOverlay}>
          <View style={styles.enrollModal}>
            <Text style={styles.modalTitle}>Advisor Batch Details</Text>
            <Text style={styles.modalMessage}>
              Enter the joining year of the batch you are advising.
            </Text>

            <TextInput
              style={styles.input}
              placeholder="e.g., 2022"
              value={joiningYear}
              onChangeText={(text) => setJoiningYear(text.replace(/[^0-9]/g, '').slice(0, 4))}
              keyboardType="numeric"
              maxLength={4}
            />

            <TouchableOpacity
              style={styles.confirmBtn}
              onPress={handleEnrollConfirm}
            >
              <Text style={styles.confirmText}>Confirm & Continue</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={{ marginTop: 15, alignItems: 'center' }}
              onPress={() => {
                setShowYearInput(false);
                setShowPrompt(true);
              }}
            >
              <Text style={{ color: '#7f8c8d' }}>Back</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>


      {/* Add Task Modal */}
      <Modal visible={showAddTaskModal} transparent animationType="slide">
        <View style={styles.modalOverlay}>
          <View style={styles.taskModal}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Add Task for Class</Text>
              <TouchableOpacity onPress={() => setShowAddTaskModal(false)}>
                <Ionicons name="close" size={24} color="#2c3e50" />
              </TouchableOpacity>
            </View>

            <TextInput
              style={styles.input}
              placeholder="Task Title (e.g., Collect Internals)"
              value={newTaskTitle}
              onChangeText={setNewTaskTitle}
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

            <ScrollView style={styles.subTaskListDraft} nestedScrollEnabled={true}>
              {newSubTasks.map((st, idx) => (
                <View key={idx} style={styles.subTaskItemDraft}>
                  <Ionicons name="radio-button-on" size={14} color="#9b59b6" />
                  <Text style={styles.subTaskTextDraft}>{st.title}</Text>
                  <TouchableOpacity onPress={() => removeSubTask(idx)}>
                    <Ionicons name="close-circle" size={20} color="#e74c3c" />
                  </TouchableOpacity>
                </View>
              ))}
            </ScrollView>



            <TouchableOpacity style={styles.submitBtn} onPress={handleAddTask}>
              <Text style={styles.submitBtnText}>Create Task</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Edit Task Modal */}
      <Modal visible={showEditTaskModal} transparent animationType="slide">
        <View style={styles.modalOverlay}>
          <View style={styles.taskModal}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Edit Task</Text>
              <TouchableOpacity onPress={() => setShowEditTaskModal(false)}>
                <Ionicons name="close" size={24} color="#2c3e50" />
              </TouchableOpacity>
            </View>

            <TextInput
              style={styles.input}
              placeholder="Task Title"
              value={editTaskTitle}
              onChangeText={setEditTaskTitle}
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

            <ScrollView style={styles.subTaskListDraft} nestedScrollEnabled={true}>
              {newSubTasks.map((st, idx) => (
                <View key={idx} style={styles.subTaskItemDraft}>
                  <Ionicons name="radio-button-on" size={14} color="#9b59b6" />
                  <Text style={styles.subTaskTextDraft}>{st.title}</Text>
                  <TouchableOpacity onPress={() => removeSubTask(idx)}>
                    <Ionicons name="close-circle" size={20} color="#e74c3c" />
                  </TouchableOpacity>
                </View>
              ))}
            </ScrollView>



            <TouchableOpacity style={styles.submitBtn} onPress={handleUpdateTask}>
              <Text style={styles.submitBtnText}>Update Task</Text>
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
    backgroundColor: '#f5f6fa',
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 16,
    backgroundColor: '#fff',
    borderBottomWidth: 1,
    borderBottomColor: '#ddd',
  },
  headerTitle: {
    flex: 1,
    textAlign: 'center',
    fontSize: 18,
    fontWeight: 'bold',
    color: '#2c3e50',
  },
  tabBar: {
    backgroundColor: '#fff',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#eee',
  },
  tab: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 20,
    marginRight: 8,
    backgroundColor: '#f1f2f6',
  },
  tabActive: {
    backgroundColor: '#e8f0fe',
  },
  tabLabel: {
    marginLeft: 6,
    color: '#7f8c8d',
    fontWeight: '600',
  },
  tabLabelActive: {
    color: '#9b59b6',
  },
  scrollContent: {
    paddingBottom: 20,
  },
  tabContent: {
    padding: 16,
  },
  card: {
    backgroundColor: '#fff',
    borderRadius: 12,
    padding: 16,
    marginBottom: 16,
    shadowColor: '#000',
    shadowOpacity: 0.05,
    shadowRadius: 5,
    elevation: 2,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: 'bold',
    color: '#2c3e50',
    marginBottom: 12,
  },
  infoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  label: {
    color: '#7f8c8d',
    fontSize: 14,
  },
  value: {
    color: '#2c3e50',
    fontSize: 14,
    fontWeight: '600',
  },
  statGrid: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  statItem: {
    flex: 1,
    alignItems: 'center',
  },
  statNumber: {
    fontSize: 24,
    fontWeight: 'bold',
    color: '#2c3e50',
  },
  statLabel: {
    fontSize: 12,
    color: '#7f8c8d',
  },
  statGood: {
    color: '#2ecc71',
  },
  statWarning: {
    color: '#f39c12',
  },
  todoHeader: {
    backgroundColor: '#9b59b6',
    padding: 20,
    paddingTop: 40,
  },
  todoHeaderTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  backButton: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  backText: {
    color: '#fff',
    marginLeft: 4,
  },
  todoHeaderIcons: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.2)',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 16,
  },
  todoCountText: {
    color: '#fff',
    marginLeft: 6,
    fontWeight: 'bold',
  },
  todoHeaderText: {
    color: '#fff',
    fontSize: 24,
    fontWeight: 'bold',
    marginTop: 10,
  },
  todoListContainer: {
    padding: 16,
  },
  taskItemContainer: {
    backgroundColor: '#fff',
    padding: 16,
    borderRadius: 12,
    marginBottom: 10,
    shadowColor: '#000',
    shadowOpacity: 0.05,
    shadowRadius: 2,
    elevation: 2,
  },
  taskItemCompleted: {
    opacity: 0.6,
  },
  taskItem: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  taskCheckmark: {
    marginRight: 12,
  },
  taskInfo: {
    flex: 1,
  },
  taskTitle: {
    color: '#2c3e50',
    fontSize: 16,
  },
  taskTitleCompleted: {
    textDecorationLine: 'line-through',
    color: '#95a5a6',
  },
  taskActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    marginTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#f9f9f9',
    paddingTop: 4,
  },
  actionButton: {
    padding: 8,
    marginLeft: 4,
  },
  messageContainer: {
    marginBottom: 10,
    flexDirection: 'row',
  },
  messageRight: {
    justifyContent: 'flex-end',
  },
  messageLeft: {
    justifyContent: 'flex-start',
  },
  messageBubble: {
    maxWidth: '80%',
    padding: 12,
    borderRadius: 16,
  },
  bubbleRight: {
    backgroundColor: '#9b59b6',
    borderBottomRightRadius: 4,
  },
  bubbleLeft: {
    backgroundColor: '#fff',
    borderBottomLeftRadius: 4,
    borderWidth: 1,
    borderColor: '#eee',
  },
  senderName: {
    fontSize: 10,
    color: '#7f8c8d',
    marginBottom: 2,
  },
  messageText: {
    color: '#2c3e50',
  },
  inputBar: {
    flexDirection: 'row',
    padding: 10,
    backgroundColor: '#fff',
    borderTopWidth: 1,
    borderTopColor: '#eee',
    alignItems: 'center',
  },
  chatInput: {
    flex: 1,
    backgroundColor: '#f1f2f6',
    borderRadius: 20,
    paddingHorizontal: 16,
    paddingVertical: 8,
    marginRight: 10,
    color: '#2c3e50',
  },
  sendButtonChat: {
    backgroundColor: '#9b59b6',
    width: 40,
    height: 40,
    borderRadius: 20,
    justifyContent: 'center',
    alignItems: 'center',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  enrollModal: {
    width: '85%',
    backgroundColor: '#fff',
    borderRadius: 16,
    padding: 24,
    alignItems: 'center',
  },
  modalTitle: {
    fontSize: 20,
    fontWeight: 'bold',
    color: '#2c3e50',
    marginBottom: 10,
  },
  modalMessage: {
    color: '#7f8c8d',
    textAlign: 'center',
    marginBottom: 20,
  },
  enrollButtons: {
    flexDirection: 'row',
    width: '100%',
    justifyContent: 'space-between',
  },
  enrollBtn: {
    flex: 1,
    padding: 12,
    borderRadius: 8,
    alignItems: 'center',
    marginHorizontal: 5,
  },
  btnYes: {
    backgroundColor: '#9b59b6',
  },
  btnNo: {
    backgroundColor: '#ecf0f1',
  },
  btnTextWhite: {
    color: '#fff',
    fontWeight: 'bold',
  },
  btnTextDark: {
    color: '#2c3e50',
    fontWeight: 'bold',
  },
  confirmBtn: {
    backgroundColor: '#9b59b6',
    paddingVertical: 12,
    paddingHorizontal: 30,
    borderRadius: 25,
    marginTop: 10,
    width: '100%',
    alignItems: 'center',
  },
  confirmText: {
    color: '#fff',
    fontWeight: 'bold',
  },
  input: {
    width: '100%',
    backgroundColor: '#f9f9f9',
    borderWidth: 1,
    borderColor: '#eee',
    borderRadius: 8,
    padding: 12,
    marginBottom: 15,
  },
  taskModal: {
    width: '90%',
    backgroundColor: '#fff',
    borderRadius: 16,
    padding: 20,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 20,
  },
  submitBtn: {
    backgroundColor: '#9b59b6',
    padding: 15,
    borderRadius: 8,
    alignItems: 'center',
    marginTop: 10,
  },
  submitBtnText: {
    color: '#fff',
    fontWeight: 'bold',
    fontSize: 16,
  },
  subTaskInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 10,
  },
  addSubBtn: {
    backgroundColor: '#9b59b6',
    width: 44,
    height: 44,
    borderRadius: 8,
    justifyContent: 'center',
    alignItems: 'center',
  },
  subTaskListDraft: {
    maxHeight: 150,
    marginBottom: 15,
  },
  subTaskItemDraft: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#f8f9fa',
    padding: 10,
    borderRadius: 8,
    marginBottom: 5,
    borderWidth: 1,
    borderColor: '#eee',
  },
  subTaskTextDraft: {
    flex: 1,
    marginLeft: 10,
    fontSize: 14,
    color: '#2c3e50',
  },
  inputLabel: {
    fontSize: 14,
    fontWeight: '600',
    color: '#7f8c8d',
    marginBottom: 8,
    marginTop: 10,
  },
  subTasksList: {
    marginTop: 8,
    paddingLeft: 4,
  },
  subTaskItemContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 4,
  },
  subTaskItem: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
  },
  subTaskHierarchy: {
    marginRight: 6,
    marginLeft: 4,
  },
  hierarchySymbol: {
    fontSize: 14,
    color: '#bdc3c7',
    fontWeight: '400',
  },
  subTaskText: {
    fontSize: 13,
    color: '#34495e',
    fontWeight: '500',
  },
  subTaskDeleteButton: {
    padding: 6,
  },
  batchTab: {
    paddingVertical: 8,
    paddingHorizontal: 16,
    borderRadius: 20,
    backgroundColor: '#f1f2f6',
    marginRight: 10,
    borderWidth: 1,
    borderColor: '#eee',
  },
  activeBatchTab: {
    backgroundColor: '#9b59b6',
    borderColor: '#9b59b6',
  },
  batchTabText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#7f8c8d',
  },
  activeBatchTabText: {
    color: '#fff',
  },
});

export default StaffAdvisorScreen;
