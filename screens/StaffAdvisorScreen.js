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
import { auth, db } from '../firebase/firebaseConfig';
import { buildStaffAdvisorsArray, getBatchAdvisors, getTodoCollectionRef, getTodoDocRef, resolveDeptCode } from '../utils/todoHelpers';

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



  useEffect(() => {
    loadUserStatus();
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

  const loadUserStatus = async () => {
    try {
      const user = auth.currentUser;
      if (!user) {
        setLoading(false);
        return;
      }

      // Check if faculty
      const facultyRef = doc(db, 'faculty', user.uid);
      const staffAdvisorRef = doc(db, 'staffAdvisors', user.uid);
      const [facultySnap, staffAdvisorSnap] = await Promise.all([
        getDoc(facultyRef),
        getDoc(staffAdvisorRef)
      ]);

      if (facultySnap.exists()) {
        const data = facultySnap.data();
        setUserData(data);
        setUserRole('faculty');
        setFacultyId(user.uid);
      }

      if (staffAdvisorSnap.exists()) {
        const advisorData = staffAdvisorSnap.data();
        const deptCode = resolveDeptCode(
          advisorData.departmentId || advisorData.department || advisorData.departmentName || userData?.departmentId || userData?.department || 'UNKNOWN',
          advisorData.departmentName || userData?.departmentName || ''
        );
        const yearId = advisorData.yearId || buildYearId(advisorData.joiningYear || advisorData.year || advisorData.advisorJoiningYear);
        const joiningYear = yearId ? yearId.replace('year_', '') : '';

        setIsStaffAdvisor(true);
        setAdvisorJoiningYear(joiningYear);
        setAdvisorDept(deptCode);
        setFacultyId(user.uid);

        await ensureYearDocument({
          departmentId: deptCode,
          yearId,
          advisorId: user.uid,
          advisorName: advisorData.advisorName || userData?.name
        });

        setupRealtimeSubscriptions(user.uid, yearId, deptCode);
      } else if (facultySnap.exists()) {
        const data = facultySnap.data();

        // CHECK FACULTY COLLECTION for advisor status (Fallback)
        if (data.isStaffAdvisor) {
          console.log('[StaffAdvisor] Found Advisor Status in Faculty Doc:', data);

          setIsStaffAdvisor(true);
          const rawYear = data.advisorJoiningYear || data.joiningYear || '';
          const yearId = buildYearId(rawYear);
          const joiningYear = yearId ? yearId.replace('year_', '') : '';
          setAdvisorJoiningYear(joiningYear);

          // Auto-connect and Subscribe
          const deptCode = resolveDeptCode(
            data.departmentId || data.department || data.departmentCode || data.dept || 'UNKNOWN',
            data.departmentName || data.department || ''
          );
          setAdvisorDept(deptCode);

          await setDoc(
            staffAdvisorRef,
            {
              advisorId: user.uid,
              advisorName: data.name || data.facultyName || 'Staff Advisor',
              departmentId: deptCode,
              departmentName: data.departmentName || data.department || deptCode,
              joiningYear: joiningYear,
              yearId: yearId,
              isStaffAdvisor: true,
              updatedAt: serverTimestamp()
            },
            { merge: true }
          );

          await ensureYearDocument({
            departmentId: deptCode,
            yearId,
            advisorId: user.uid,
            advisorName: data.name || data.facultyName
          });

          autoConnectReps(joiningYear, deptCode);
          setupRealtimeSubscriptions(user.uid, yearId, deptCode);
        } else {
          // If not marked in faculty doc, prompt to enroll
          console.log('[StaffAdvisor] Not marked as Staff Advisor.');
          setShowPrompt(true);
        }
      } else {
        // Check if Rep (in users collection)
        const userRef = doc(db, 'users', user.uid);
        const userSnap = await getDoc(userRef);
        if (userSnap.exists()) {
          const data = userSnap.data();
          if (!data.isRepresentative) {
            Alert.alert('Access Denied', 'Only Class Representatives can access this portal.');
            navigation.goBack();
            return;
          }
          setUserData(data);
          setUserRole('rep');

          // Rep/Student/Official Rep needs to find their Staff Advisor
          const joiningYear = data.joiningYear;
          const dept = data.department || data.departmentCode || data.departmentId;

          console.log('[StaffAdvisor] Rep looking for advisor:', { joiningYear, dept });

          if (!joiningYear || !dept) {
            console.warn('[StaffAdvisor] Rep profile incomplete:', { joiningYear, dept });
            Alert.alert('Configuration Issue', 'Your profile is missing department or joining year information.');
            navigation.goBack();
            return;
          }

          // Fetch ALL advisors for this batch using consolidated helper
          const advisors = await getBatchAdvisors(joiningYear, dept, dept);
          if (advisors.length > 0) {
            console.log('[StaffAdvisor] Found Batch Advisors:', advisors.map(a => a.name));
            const firstAdvisorId = advisors[0].id;
            const allNames = advisors.map(a => a.name).join(', ');

            setFacultyId(firstAdvisorId);
            setIsStaffAdvisor(true);
            setAdvisorJoiningYear(joiningYear);
            setAdvisorDept(repDeptCode);
            setAdvisorList(advisors);

            setupRealtimeSubscriptions(firstAdvisorId, joiningYear, repDeptCode);
            setConnectedReps([{ id: user.uid, name: data.name, joiningYear: data.joiningYear }]);
            setUserData(prev => ({ ...prev, advisorName: allNames }));
          } else {
            console.warn('[StaffAdvisor] No advisor found for batch:', { joiningYear, repDeptCode });
            Alert.alert('No Advisor', 'Your class does not have an assigned Staff Advisor yet.');
            navigation.goBack();
          }
        }
      }
    } catch (error) {
      console.error('Error loading user status:', error);
      Alert.alert('Error', 'Failed to load status');
    } finally {
      setLoading(false);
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
    if (!year) {
      console.warn('[StaffAdvisor] autoConnectReps: Missing year');
      return;
    }

    try {
      setConnectionStatus('connecting');

      // 1. Resolve Constants
      const targetYearInt = parseInt(year) || parseInt(year.toString().replace('year_', ''));
      const targetYearStr = targetYearInt?.toString() || year.toString();

      // Get department identifiers from all possible sources
      const rawDeptId = (department || userData?.departmentId || '').toString().toUpperCase().trim();
      const rawDeptName = (userData?.departmentName || userData?.department || '').toString().toUpperCase().trim();

      console.log(`[StaffAdvisor] Starting Auto-Connect: Year=${targetYearInt}, DeptID=${rawDeptId}, DeptName=${rawDeptName}`);

      // 2. Resolve Department Short Code (The "Single Source of Truth" for paths)
      const resolvedCode = resolveDeptCode(department || rawDeptId || rawDeptName);
      setAdvisorDept(resolvedCode);

      // If still a long ID/Name, try to fallback to a mapping or use as is
      console.log(`[StaffAdvisor] Resolved Short Code: ${resolvedCode}`);

      // 3. Build Search Variations
      const deptVariations = [...new Set([resolvedCode, rawDeptId, rawDeptName])].filter(v => v);
      const collectionVariations = [...new Set([`department_${resolvedCode}`, `department_${rawDeptId}`, `department_${rawDeptName}`])].filter(v => v);

      let foundRepsList = [];

      // 4. Search "classrepresentative" collection (Authoritative Link - DueList Pattern)
      const years = ['year1', 'year2', 'year3', 'year4', 'year_1', 'year_2', 'year_3', 'year_4'];
      const deptsArray = ['CSE', 'IT', 'ECE', 'EEE', 'MECH', 'CIVIL', 'AIDS'];
      const currentFacultyId = auth.currentUser?.uid;
      for (const y of years) {
        for (const d of deptsArray) {
          const collName = `department_${d}`;
          try {
            const crRef = collection(db, 'classrepresentative', y, collName);
            const q = query(crRef, where('facultyId', '==', currentFacultyId));
            const crSnap = await getDocs(q);

            if (!crSnap.empty) {
              console.log(`[StaffAdvisor] Found authoritative Rep link in ${y}/${d}`);
              for (const docSnap of crSnap.docs) {
                const crData = docSnap.data();
                if (crData.active === false) continue;


                if (true) { // Using authoritative facultyId link
                  // CRITICAL: Try to find the AUTH UID for this Rep using their email
                  let authUid = crData.studentId || crData.id || docSnap.id;
                  const repEmail = (crData.email || '').toLowerCase().trim();

                  if (repEmail) {
                    const userQuery = query(collection(db, 'users'), where('email', '==', repEmail), limit(1));
                    const userSnap = await getDocs(userQuery);
                    if (!userSnap.empty) {
                      authUid = userSnap.docs[0].id;
                      console.log(`[StaffAdvisor] Resolved Auth UID for ${repEmail}: ${authUid}`);
                    }
                  }

                  if (!foundRepsList.some(r => r.repId === authUid)) {
                    foundRepsList.push({
                      id: docSnap.id,
                      repId: authUid,
                      repName: crData.name || crData.repName || 'Unknown Rep',
                      departmentId: d,
                      joiningYear: crData.joiningYear || targetYearInt,
                      email: repEmail,
                      ...crData
                    });
                  }
                }
              }
            }
          } catch (e) {
            // Silently skip non-existent paths
          }
        }
      }

      // 5. Search "users" collection (Broad Query)
      try {
        const usersRef = collection(db, 'users');
        const q1 = query(usersRef, where('role', 'in', ['CR', 'cr', 'representative', 'Rep', 'rep']));
        const q2 = query(usersRef, where('isRepresentative', '==', true));

        const [snap1, snap2] = await Promise.all([getDocs(q1), getDocs(q2)]);
        const combinedDocs = [...snap1.docs, ...snap2.docs];
        const uniqueDocs = new Map();
        combinedDocs.forEach(d => uniqueDocs.set(d.id, d));

        console.log(`[StaffAdvisor] Scanning ${uniqueDocs.size} users with CR roles.`);

        uniqueDocs.forEach(doc => {
          const data = doc.data();
          const userDeptId = (data.departmentId || '').toString().toUpperCase().trim();
          const userDeptCode = (data.departmentCode || '').toString().toUpperCase().trim();
          const userDeptName = (data.department || data.departmentName || '').toString().toUpperCase().trim();
          const userYear = data.joiningYear;
          const userEmail = (data.email || '').toLowerCase().trim();

          const yearMatches = (userYear == targetYearInt || userYear?.toString() == targetYearStr);
          const deptMatches = deptVariations.some(v =>
            userDeptId === v || userDeptCode === v || userDeptName === v
          );

          if (yearMatches && deptMatches) {
            // Check if already found by email to avoid duplicates but ensure Auth UID is used
            const existingIdx = foundRepsList.findIndex(r => (r.email && r.email === userEmail) || r.repId === doc.id);

            if (existingIdx !== -1) {
              console.log(`[StaffAdvisor] Updating existing rep entry to Auth UID for: ${data.name}`);
              foundRepsList[existingIdx].repId = doc.id; // Ensure Auth UID
              foundRepsList[existingIdx].repName = data.name;
            } else {
              console.log(`[StaffAdvisor] New User Match Found: ${data.name} (UID: ${doc.id})`);
              foundRepsList.push({
                id: doc.id,
                repId: doc.id,
                repName: data.name,
                departmentId: resolvedCode,
                departmentName: rawDeptName,
                joiningYear: targetYearInt,
                email: userEmail,
                ...data
              });
            }
          }
        });
      } catch (e) {
        console.warn('[StaffAdvisor] Error scanning users:', e.message);
      }

      // 6. Update State and Firestore
      console.log(`[StaffAdvisor] Auto-Connect complete. Found ${foundRepsList.length} Reps.`);
      setConnectedReps(foundRepsList);

      const currentUser = auth.currentUser;
      if (currentUser && foundRepsList.length > 0) {
        setConnectionStatus('connected');
        const staffAdvisorRef = doc(db, 'staffAdvisors', currentUser.uid);
        const advisedRepsData = foundRepsList.map(r => ({
          repId: r.repId || r.id,
          repName: r.repName || r.name,
          joiningYear: r.joiningYear,
          departmentId: r.departmentId || resolvedCode
        }));

        const yearId = buildYearId(targetYearStr);
        const saData = {
          advisorId: currentUser.uid,
          advisorName: userData?.name || userData?.facultyName || 'Staff Advisor',
          departmentId: resolvedCode,
          departmentName: rawDeptName,
          joiningYear: targetYearStr,
          yearId: yearId,
          isStaffAdvisor: true,
          advisedReps: advisedRepsData,
          updatedAt: serverTimestamp()
        };

        await setDoc(staffAdvisorRef, saData, { merge: true });
        await ensureYearDocument({
          departmentId: resolvedCode,
          yearId,
          advisorId: currentUser.uid,
          advisorName: userData?.name || userData?.facultyName
        });

        setupRealtimeSubscriptions(currentUser.uid, yearId, resolvedCode);
      } else {
        setConnectionStatus('awaiting');
      }

    } catch (error) {
      console.error('[StaffAdvisor] Critical error in auto-connection:', error);
      setConnectionStatus('awaiting');
    }
  };


  const setupRealtimeSubscriptions = (fId, year, deptParam) => {
    if (!fId || !year) {
      console.warn('Cannot setup subscriptions: missing facultyId or year', { fId, year });
      return () => { };
    }

    // Resolve department code
    // Pass department Name if available to ensure UUIDs are resolved to Standard Codes (e.g. IT)
    const deptName = userData?.departmentName || userData?.deptName || '';
    const resolvedDept = resolveDeptCode(
      deptParam || advisorDept || userData?.departmentId || userData?.department,
      deptName
    );
    const yearStr = (year || '').toString().replace('year_', '');

    console.log('[StaffAdvisor] Subscribing to todos:', { dept: resolvedDept, year: yearStr });

    // Subscribe to Tasks using the new collection structure
    const todoCollectionRef = getTodoCollectionRef(resolvedDept, yearStr);

    if (!todoCollectionRef) {
      console.error('[StaffAdvisor] Failed to create todo collection reference');
      return () => { };
    }

    const unsubTasks = onSnapshot(todoCollectionRef, (snap) => {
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

    // Subscribe to Chat (Shared by department and year)
    // Using simple client-side filtering + composite query if index exists
    // Fallback: Query by year only (since index might be missing for dept+year) and filter client-side if needed
    // Best approach: Use department + year query. If index missing, it will error in console, but user can create it.

    // Note: We use the resolvedDept logic to ensure all advisors of same dept see same chats
    const chatQuery = query(
      collection(db, 'staffAdvisorChats'),
      where('department', '==', resolvedDept),
      where('advisorJoiningYear', '==', yearStr)
    );

    const unsubChat = onSnapshot(chatQuery, (snap) => {
      const chatList = snap.docs.map(doc => ({ id: doc.id, ...doc.data() }));
      // Sort asc by timestamp
      chatList.sort((a, b) => {
        const tA = a.timestamp?.toMillis ? a.timestamp.toMillis() : 0;
        const tB = b.timestamp?.toMillis ? b.timestamp.toMillis() : 0;
        return tA - tB;
      });
      setMessages(chatList);
    });

    return () => {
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
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Advisor Information</Text>
        <View style={styles.infoRow}>
          <Text style={styles.label}>Assigned Joining Year:</Text>
          <Text style={styles.value}>{advisorJoiningYear}</Text>
        </View>
        <View style={styles.infoRow}>
          <Text style={styles.label}>Department:</Text>
          <Text style={styles.value}>{(userData?.department || userData?.departmentName || 'N/A').toUpperCase()}</Text>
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
                  })).values()).map((rep, idx) => (
                    <View key={idx} style={{ alignItems: 'flex-end', marginTop: idx > 0 ? 12 : 0, paddingBottom: 8, borderBottomWidth: idx < connectedReps.length - 1 ? 0.5 : 0, borderBottomColor: '#eee' }}>
                      <Text style={[styles.value, { fontWeight: '700', fontSize: 15 }]}>{rep.repName || rep.name}</Text>
                      <Text style={[styles.label, { fontSize: 13, marginTop: 4, color: '#555' }]}>
                        {rep.joiningYear} Batch • {(rep.departmentName || rep.departmentId || '').toUpperCase()}
                      </Text>
                    </View>
                  ))}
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
});

export default StaffAdvisorScreen;
