import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useFocusEffect, useRouter } from 'expo-router';
import { signOut } from 'firebase/auth';
import { collection, collectionGroup, doc, getDoc, getDocs, onSnapshot, query, serverTimestamp, updateDoc, where } from 'firebase/firestore';
import { useCallback, useEffect, useState } from 'react';
import {
    ActivityIndicator,
    Alert,
    FlatList,
    ScrollView,
    StyleSheet,
    Text,
    TouchableOpacity,
    View
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { auth, db } from '../firebase/firebaseConfig';
import { getYearDisplayLabel, loadAcademicYear } from '../utils/academicYearManager';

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

const CRDashboard = () => {
  const router = useRouter();
  const [crData, setCRData] = useState(null);
  const [userName, setUserName] = useState('Class Representative');
  
  // Tab state
  const [activeTab, setActiveTab] = useState('overview');
  
  // Tasks State
  const [tasks, setTasks] = useState([]);
  const [loadingTasks, setLoadingTasks] = useState(false);

  useEffect(() => {
    const init = async () => {
      await loadAcademicYear();
      await loadCRData();
    };
    init();
  }, []);

  // Refresh CR profile and advisor details every time the screen is revisited
  useFocusEffect(
    useCallback(() => {
      const refreshAll = async () => {
        const authUid = auth.currentUser?.uid || await AsyncStorage.getItem('authUid');
        if (authUid) {
          // 1. Refresh profile (Year, Dept, etc.)
          const updatedProfile = await syncCRProfileWithFirestore(authUid);

          // 2. Fetch/Refresh Advisor Details from Firestore (Fix for disappearing name)
          await fetchAdvisorDetails(authUid, updatedProfile);
          
          // 3. Setup tasks subscription
          if (updatedProfile) {
            setupTasksSubscription(updatedProfile);
          }
        }
      };
      refreshAll();
    }, [])
  );

  const fetchAdvisorDetails = async (uid, currentProfile) => {
    try {
      console.log('📡 Fetching Advisor details for focus refresh...');

      // User requested path: classReps/{repId} -> advisorId
      const repDocRef = doc(db, 'classReps', uid);
      const repSnap = await getDoc(repDocRef);

      let advisorId = null;
      if (repSnap.exists()) {
        advisorId = repSnap.data().advisorId;
      }

      // Secondary path: if not in classReps, check users collection (common fallback)
      if (!advisorId) {
        const userDocRef = doc(db, 'users', uid);
        const userSnap = await getDoc(userDocRef);
        if (userSnap.exists()) {
          advisorId = userSnap.data().linkedStaffAdvisorId || userSnap.data().advisorId;
        }
      }

      if (advisorId) {
        console.log('🔍 Found Advisor ID:', advisorId);
        const advisorRef = doc(db, 'staffAdvisors', advisorId);
        const advisorSnap = await getDoc(advisorRef);

        if (advisorSnap.exists()) {
          const advisorData = advisorSnap.data();
          const adName = advisorData.advisorName || advisorData.name || advisorData.facultyName || 'Staff Advisor';

          console.log('✅ Resolved Advisor Name:', adName);

          // Update state using functional update to keep other profile data
          setCRData(prev => {
            const newData = { ...prev, advisorName: adName };
            // Sync with storage as well
            AsyncStorage.setItem('crData', JSON.stringify(newData)).catch(() => { });
            return newData;
          });
          return;
        }
      }

      // If direct paths fail, use the thorough search logic if profile is available
      if (currentProfile) {
        await syncWithAdvisor(currentProfile);
      }
    } catch (error) {
      console.error('❌ Error in fetchAdvisorDetails:', error);
    }
  };

  const loadCRData = async () => {
    try {
      const storedCRData = await AsyncStorage.getItem('crData');
      const authUid = await AsyncStorage.getItem('authUid') || auth.currentUser?.uid;

      if (storedCRData) {
        const data = JSON.parse(storedCRData);
        setCRData(data);
        setUserName(data.name || 'Class Representative');
      }

      // 1. Sync from Profile (Cached Source)
      let updatedCRData = null;
      if (authUid) {
        updatedCRData = await syncCRProfileWithFirestore(authUid);
      }

      // 2. Use the UPDATED data from syncCRProfileWithFirestore
      const currentData = updatedCRData || (storedCRData ? JSON.parse(storedCRData) : null);
      if (currentData?.studentId && currentData?.departmentId) {
        await fetchCurrentYearFromFirestore(currentData.studentId, currentData.departmentId);
      }

      // 3. Sync Advisor with the UPDATED data
      if (currentData) {
        await syncWithAdvisor(currentData);
      }
    } catch (error) {
      console.error('Error loading CR data:', error);
    }
  };

  /**
   * Syncs the CR profile with the users collection and official student record.
   * This ensures the dashboard always shows the live academic year.
   * @returns {Object} Updated CR data
   */
  const syncCRProfileWithFirestore = async (uid) => {
    try {
      const userDocRef = doc(db, 'users', uid);
      const userSnap = await getDoc(userDocRef);

      if (userSnap.exists()) {
        const userData = userSnap.data();
        const email = userData.email?.toLowerCase().trim();

        let liveCurrentYear = parseInt(userData.currentYear || userData.year_level || 1, 10);
        let liveJoiningYear = parseInt(userData.joiningYear, 10);

        let liveDeptName = userData.departmentName || userData.department || '';

        // EXTRA SECURITY: Cross-reference with the actual student record (Single Source of Truth)
        if (email) {
          try {
            const studentsRef = collectionGroup(db, 'students');
            const studentQuery = query(studentsRef, where('email', '==', email));
            const studentSnap = await getDocs(studentQuery);

            if (!studentSnap.empty) {
              const studentData = studentSnap.docs[0].data();
              const studentYear = parseInt(studentData.currentYear || studentData.year_level || 0, 10);
              const studentJoiningYear = parseInt(studentData.joiningYear, 10);
              const pathYear = studentSnap.docs[0].ref.path.match(/year(\d)/)?.[1];

              const confirmedYear = studentYear || (pathYear ? parseInt(pathYear, 10) : liveCurrentYear);

              if (confirmedYear && confirmedYear !== liveCurrentYear) {
                console.log(`📡 Academic Year Sync: Student record shows Year ${confirmedYear}, updating profile...`);
                liveCurrentYear = confirmedYear;
              }

              if (studentJoiningYear && !isNaN(studentJoiningYear)) {
                liveJoiningYear = studentJoiningYear;
              }

              if (studentData.departmentName && !liveDeptName) {
                liveDeptName = studentData.departmentName;
              }
            }
          } catch (e) {
            console.warn('⚠️ Student record cross-reference failed', e.message);
          }
        }

        const updatedData = {
          name: userData.name,
          email: email,
          currentYear: liveCurrentYear,
          joiningYear: liveJoiningYear || 2023, // Fallback if still missing, or take from user input
          departmentId: userData.departmentId || userData.departmentCode,
          departmentName: liveDeptName,
          studentId: userData.studentId || userData.linkedStudentId,
        };

        // Use functional set to preserve advisorName if it's already there
        setCRData(prev => ({
          ...prev,
          ...updatedData,
          advisorName: updatedData.advisorName || prev?.advisorName
        }));
        setUserName(userData.name || 'Class Representative');

        // Update AsyncStorage with merged data
        const stored = await AsyncStorage.getItem('crData');
        const parsed = stored ? JSON.parse(stored) : {};
        const merged = { ...parsed, ...updatedData };
        await AsyncStorage.setItem('crData', JSON.stringify(merged));

        return merged;
      }
      return null;
    } catch (error) {
      console.error('Error syncing profile:', error);
      return null;
    }
  };

  /**
   * Syncs with Staff Advisor:
   * 1. Finds advisor by joiningYear + departmentId
   * 2. Updates local state with advisorName
   * 3. ADD/UPDATE self in Advisor's advisedReps array
   */
  const syncWithAdvisor = async (crProfile) => {
    if (!crProfile || (!crProfile.joiningYear && !crProfile.currentYear) || !crProfile.departmentId) return;

    try {
      const { joiningYear, departmentId, studentId, name, departmentName } = crProfile;
      const targetYearInt = parseInt(joiningYear);
      const targetYearStr = targetYearInt?.toString() || joiningYear?.toString();

      const deptCode = (departmentId || '').toUpperCase().trim();
      const deptNameStr = (departmentName || '').toUpperCase().trim();

      console.log(`[CRDashboard] Syncing: Year=${targetYearStr}, DeptID=${deptCode}, DeptName=${deptNameStr}`);

      // 1. Resolve Department Short Code (Single Source of Truth)
      let resolvedCode = deptCode;
      if (deptCode.includes('INFORMATION TECHNOLOGY') || deptNameStr.includes('INFORMATION TECHNOLOGY')) resolvedCode = 'IT';
      else if (deptCode.includes('COMPUTER SCIENCE') || deptNameStr.includes('COMPUTER SCIENCE')) resolvedCode = 'CSE';
      else if (deptCode.includes('ELECTRONICS') || deptNameStr.includes('ELECTRONICS')) resolvedCode = 'ECE';
      else if (deptCode.includes('MECHANICAL') || deptNameStr.includes('MECHANICAL')) resolvedCode = 'MECH';
      else if (deptCode.includes('CIVIL') || deptNameStr.includes('CIVIL')) resolvedCode = 'CIVIL';
      else if (deptCode.includes('ELECTRICAL') || deptNameStr.includes('ELECTRICAL')) resolvedCode = 'EEE';

      // 2. Prepare variations for searching
      const deptVariations = [...new Set([resolvedCode, deptCode, deptNameStr])].filter(v => v);
      const uniqueDepts = deptVariations.map(v => v.toUpperCase());

      console.log(`[CRDashboard] Searching for advisor with depts:`, uniqueDepts);

      // 3. Search Strategy 1: Find any advisor who ALREADY has this CR listed
      let advisorDoc = null;
      let advisorData = null;
      const myId = auth.currentUser?.uid || studentId;
      const myEmail = (crProfile.email || '').toLowerCase().trim();

      const saQuery = query(
        collection(db, 'staffAdvisors'),
        where('isStaffAdvisor', '==', true)
      );

      const saSnap = await getDocs(saQuery);
      console.log(`[CRDashboard] Checking ${saSnap.docs.length} advisors for existing link...`);

      // First pass: Check for explicit inclusion in advisedReps
      const explicitMatch = saSnap.docs.find(d => {
        const dData = d.data();
        const reps = dData.advisedReps || [];
        return reps.some(r => r.repId === myId || (r.email && r.email.toLowerCase().trim() === myEmail));
      });

      if (explicitMatch) {
        console.log('[CRDashboard] Found explicit link in advisedReps');
        advisorDoc = explicitMatch;
        advisorData = explicitMatch.data();
      } else {
        // Second pass: Find by matching Year + Department criteria
        console.log('[CRDashboard] No explicit link found, searching by Dept/Year criteria...');
        const criteriaMatch = saSnap.docs.find(d => {
          const dData = d.data();
          const dYear = dData.joiningYear;
          const dDept = (dData.departmentId || dData.departmentName || dData.department || '').toUpperCase().trim();

          const yearMatches = (dYear?.toString() === targetYearStr);
          const deptMatches = uniqueDepts.includes(dDept);
          return yearMatches && deptMatches;
        });

        if (criteriaMatch) {
          advisorDoc = criteriaMatch;
          advisorData = criteriaMatch.data();
        } else {
          // Third Strategy: Check faculty collection as a last resort
          console.log('[CRDashboard] Checking faculty collection for matching criteria...');
          const facultySnap = await getDocs(query(collection(db, 'faculty'), where('isStaffAdvisor', '==', true)));
          const facultyMatch = facultySnap.docs.find(d => {
            const dData = d.data();
            // Check advisorJoiningYear for staff advisors
            const dYear = dData.advisorJoiningYear || dData.joiningYear;
            const dDept = (dData.departmentId || dData.departmentName || dData.department || '').toUpperCase().trim();
            return (dYear?.toString() === targetYearStr) && uniqueDepts.includes(dDept);
          });

          if (facultyMatch) {
            advisorDoc = facultyMatch;
            advisorData = facultyMatch.data();
          }
        }
      }

      if (advisorDoc && advisorData) {
        let adName = advisorData.advisorName || advisorData.facultyName || advisorData.name;
        const advisorUid = advisorData.advisorId || advisorDoc.id;

        // 1. If name is missing or a generic placeholder, try to fetch the real name from users/faculty
        if (!adName || adName === 'Staff Advisor') {
          try {
            const advisorUserSnap = await getDoc(doc(db, 'users', advisorUid));
            if (advisorUserSnap.exists()) {
              adName = advisorUserSnap.data().name;
            } else {
              const advisorFacultySnap = await getDoc(doc(db, 'faculty', advisorUid));
              if (advisorFacultySnap.exists()) {
                adName = advisorFacultySnap.data().name;
              }
            }
          } catch (e) {
            console.warn('[CRDashboard] Could not fetch real advisor name:', e.message);
          }
        }

        // Final fallback if name is still missing
        if (!adName || adName === 'Staff Advisor') {
          adName = advisorData.advisorName || advisorData.name || 'Staff Advisor';
        }

        console.log('[CRDashboard] Resolved Staff Advisor:', adName);

        // Update local state and cache
        setCRData(prev => ({ ...prev, advisorName: adName }));
        const currentStored = await AsyncStorage.getItem('crData');
        if (currentStored) {
          const parsed = JSON.parse(currentStored);
          await AsyncStorage.setItem('crData', JSON.stringify({ ...parsed, advisorName: adName }));
        }

        // 4. Register self in Advisor's advisedReps if not already there
        if (advisorDoc.ref.path.includes('staffAdvisors')) {
          const currentReps = advisorData.advisedReps || [];
          const isAlreadyListed = currentReps.some(r => r.repId === myId || (r.email && r.email.toLowerCase().trim() === myEmail));

          if (!isAlreadyListed) {
            const newRepEntry = {
              repId: myId,
              repName: name,
              email: myEmail,
              joiningYear: targetYearInt,
              departmentId: resolvedCode,
              role: 'CR'
            };
            await updateDoc(advisorDoc.ref, {
              advisedReps: [...currentReps, newRepEntry],
              updatedAt: serverTimestamp()
            });
            console.log('[CRDashboard] Success: Established and saved connection to advisor');
          }
        }
      } else {
        console.log(`[CRDashboard] Result: No Staff Advisor found for this Rep.`);
        setCRData(prev => ({ ...prev, advisorName: null }));
        // Clean cache too
        const currentStored = await AsyncStorage.getItem('crData');
        if (currentStored) {
          const parsed = JSON.parse(currentStored);
          delete parsed.advisorName;
          await AsyncStorage.setItem('crData', JSON.stringify(parsed));
        }
      }

    } catch (e) {
      console.error('[CRDashboard] Advisor sync error:', e);
    }
  };

  const fetchCurrentYearFromFirestore = async (studentId, departmentId) => {
    if (!studentId || !departmentId) return;
    try {
      // Search for the CR's current record across all year collections
      const years = ['year_1', 'year_2', 'year_3', 'year_4'];

      for (const year of years) {
        try {
          const crRef = collection(db, 'classrepresentative', year, `department_${departmentId}`);
          const q = query(crRef, where('studentId', '==', studentId));
          const snapshot = await getDocs(q);

          if (!snapshot.empty) {
            const crDoc = snapshot.docs[0].data();
            const yearNum = parseInt(year.replace('year_', ''), 10) || 1;

            // Update local state with numeric source
            setCRData(prev => ({ ...prev, currentYear: yearNum }));
            console.log(`✅ Found assignment in ${year} - Syncing to Year ${yearNum}`);
            break;
          }
        } catch (error) {
          continue;
        }
      }
    } catch (error) {
      console.error('Error fetching current year from Firestore:', error);
    }
  };

  const handleLogout = () => {
    Alert.alert(
      'Logout',
      'Are you sure you want to logout?',
      [
        {
          text: 'Cancel',
          style: 'cancel',
        },
        {
          text: 'Logout',
          style: 'destructive',
          onPress: async () => {
            try {
              await signOut(auth);
              await AsyncStorage.clear();
              router.replace('/role-select');
            } catch (error) {
              console.error('Logout error:', error);
              Alert.alert('Error', 'Failed to logout. Please try again.');
            }
          },
        },
      ]
    );
  };

  // Setup real-time tasks subscription
  const setupTasksSubscription = (profile) => {
    if (!profile) return;

    const joiningYear = profile.joiningYear;
    const deptId = profile.departmentId || profile.department;
    
    if (!joiningYear || !deptId) {
      console.warn('[CRDashboard] Missing joiningYear or departmentId for tasks subscription');
      return;
    }

    setLoadingTasks(true);
    const resolvedDept = resolveDeptCode(deptId);
    const yearId = `year_${joiningYear}`;
    
    console.log('[CRDashboard] Setting up tasks subscription:', { yearId, resolvedDept });

    try {
      const todosRef = collection(db, 'todos', resolvedDept, yearId);
      const unsubscribe = onSnapshot(todosRef, (snapshot) => {
        const tasksList = snapshot.docs.map(doc => ({
          id: doc.id,
          ...doc.data(),
          deptDoc: resolvedDept,
          yearSubcol: yearId
        }));
        
        console.log('[CRDashboard] Received tasks:', tasksList.length);
        setTasks(tasksList);
        setLoadingTasks(false);
      }, (error) => {
        console.error('[CRDashboard] Tasks subscription error:', error);
        setLoadingTasks(false);
      });

      return unsubscribe;
    } catch (error) {
      console.error('[CRDashboard] Error setting up tasks subscription:', error);
      setLoadingTasks(false);
    }
  };

  // Handle task status toggle
  const handleToggleTaskStatus = async (task) => {
    try {
      const taskRef = doc(db, 'todos', task.deptDoc, task.yearSubcol, task.id);
      const newStatus = task.status === 'completed' ? 'pending' : 'completed';
      
      await updateDoc(taskRef, {
        status: newStatus,
        completedAt: newStatus === 'completed' ? serverTimestamp() : null,
        updatedAt: serverTimestamp()
      });
    } catch (error) {
      console.error('Error updating task status:', error);
    }
  };

  // Handle subtask toggle
  const handleToggleSubTask = async (task, subTaskIndex) => {
    try {
      const taskRef = doc(db, 'todos', task.deptDoc, task.yearSubcol, task.id);
      const updatedSubTasks = [...(task.subTasks || [])];
      updatedSubTasks[subTaskIndex] = {
        ...updatedSubTasks[subTaskIndex],
        completed: !updatedSubTasks[subTaskIndex].completed
      };

      await updateDoc(taskRef, {
        subTasks: updatedSubTasks,
        updatedAt: serverTimestamp()
      });
    } catch (error) {
      console.error('Error toggling subtask:', error);
    }
  };

  const allMenuItems = [
    {
      id: '1',
      title: 'Student Management',
      icon: 'people',
      color: '#234e63',
      description: 'View class students',
      screen: '/student-management',
    },
    {
      id: '2',
      title: 'Attendance',
      icon: 'checkbox',
      color: '#2f6f44',
      description: 'Mark attendance',
      screen: '/attendance-management',
    },
    {
      id: '3',
      title: 'Timetable',
      icon: 'calendar',
      color: '#5b3f72',
      description: 'View class schedule',
      screen: '/timetable',
    },
    {
      id: '4',
      title: 'Announcements',
      icon: 'megaphone',
      color: '#b56a2b',
      description: 'View announcements',
      screen: { pathname: '/send-announcement', params: { mode: 'view' } },
    },
    {
      id: '5',
      title: 'To-Do List',
      icon: 'checkmark-circle',
      color: '#16a085',
      description: 'Manage tasks',
      screen: '/todo-list',
    },
    {
      id: '6',
      title: 'Staff Advisor Portal',
      icon: 'shield',
      color: '#9b59b6',
      description: 'Communication & Tasks',
      screen: '/staff-advisor',
    },
    {
      id: '7',
      title: 'Password Sharing',
      icon: 'key',
      color: '#1f6feb',
      description: 'Share temp passwords',
      screen: '/password-sharing',
    },
    {
      id: '8',
      title: 'Task Assignments',
      icon: 'clipboard',
      color: '#e67e22',
      description: 'View assigned tasks',
      screen: '/cr-task-assignment',
    },
    {
      id: '9',
      title: 'Due List',
      icon: 'receipt',
      color: '#2c7fb8',
      description: 'View dues status',
      screen: '/cr-due-list',
    },
  ];

  // Filter out Student Management and Staff Advisor Portal
  const menuItems = allMenuItems.filter(item => item.id !== '1' && item.id !== '6');

  // Render functions for tabs
  const renderOverviewTab = () => (
    <ScrollView contentContainerStyle={styles.scrollContent}>
      {/* Profile Card */}
      {crData && (
        <View style={styles.profileCard}>
          <View style={styles.profileHeader}>
            <View style={styles.profileAvatar}>
              <Text style={styles.profileAvatarText}>
                {crData.name?.charAt(0) || 'C'}
              </Text>
            </View>
            <View style={styles.profileInfo}>
              <Text style={styles.profileName}>{crData.name}</Text>
              <Text style={styles.profileEmail}>{crData.email}</Text>
            </View>
          </View>
          <View style={styles.profileDetails}>
            <View style={styles.profileDetailRow}>
              <Ionicons name="school-outline" size={16} color="#7f8c8d" />
              <Text style={styles.profileDetailText}>
                Year: {crData.joiningYear ? `${crData.joiningYear} Batch` : (crData.currentYear ? getYearDisplayLabel(crData.currentYear) : 'N/A')}
              </Text>
            </View>
            <View style={styles.profileDetailRow}>
              <Ionicons name="business-outline" size={16} color="#7f8c8d" />
              <Text style={styles.profileDetailText}>
                Department: {crData.departmentName || crData.departmentId}
              </Text>
            </View>
            <View style={styles.profileDetailRow}>
              <Ionicons name="person-outline" size={16} color="#7f8c8d" />
              <Text style={[styles.profileDetailText, { color: crData.advisorName ? '#2c3e50' : '#e74c3c' }]}>
                Staff Advisor: {crData.advisorName || 'Not assigned yet'}
              </Text>
            </View>
          </View>
        </View>
      )}

      {/* Quick Stats */}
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

      {/* Menu Grid */}
      <Text style={styles.sectionTitle}>Quick Access</Text>
      <View style={styles.menuGrid}>
        {menuItems.map(item => (
          <TouchableOpacity
            key={item.id}
            style={[styles.menuCard, { borderColor: item.color + '22' }]}
            activeOpacity={0.9}
            onPress={() => router.push(item.screen)}
          >
            <View style={[styles.iconContainer, { backgroundColor: item.color + '15' }]}>
              <Ionicons name={item.icon} size={32} color={item.color} />
            </View>
            <Text style={styles.cardTitleSmall}>{item.title}</Text>
            <Text style={styles.cardDescription}>{item.description}</Text>
            <View style={styles.arrowContainer}>
              <Ionicons name="chevron-forward" size={16} color={item.color} />
            </View>
          </TouchableOpacity>
        ))}
      </View>

      {/* Info Section */}
      <View style={styles.infoSection}>
        <View style={styles.infoCard}>
          <Ionicons name="information-circle" size={24} color="#3498db" />
          <View style={styles.infoTextContainer}>
            <Text style={styles.infoTitle}>Your Responsibilities</Text>
            <Text style={styles.infoText}>
              As a Class Representative, you help coordinate between students and faculty.
            </Text>
          </View>
        </View>
      </View>
    </ScrollView>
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
          </View>
        </View>
        <Text style={styles.todoHeaderText}>To-Do Tasks</Text>
      </View>

      <View style={styles.todoListContainer}>
        {loadingTasks ? (
          <View style={styles.centerContainer}>
            <ActivityIndicator size="large" color="#0f5f73" />
          </View>
        ) : (
          <FlatList
            data={tasks}
            keyExtractor={item => item.id}
            scrollEnabled={true}
            renderItem={({ item }) => (
              <View style={[styles.taskItemContainer, item.status === 'completed' && styles.taskItemCompleted]}>
                <TouchableOpacity
                  style={styles.taskItem}
                  onPress={() => handleToggleTaskStatus(item)}
                >
                  <View style={styles.taskCheckmark}>
                    <Ionicons
                      name={item.status === 'completed' ? 'checkmark-circle' : 'ellipse-outline'}
                      size={26}
                      color={item.status === 'completed' ? '#2ecc71' : '#bdc3c7'}
                    />
                  </View>
                  <View style={styles.taskInfo}>
                    <Text style={[styles.taskTitle, item.status === 'completed' && styles.taskTitleCompleted]}>
                      {item.title}
                    </Text>
                    {/* Sub-tasks Section */}
                    {item.subTasks && item.subTasks.length > 0 && (
                      <View style={styles.subTasksList}>
                        {item.subTasks.map((st, idx) => (
                          <TouchableOpacity
                            key={idx}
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
                        ))}
                      </View>
                    )}
                  </View>
                </TouchableOpacity>
              </View>
            )}
            ListEmptyComponent={() => (
              <View style={styles.emptyState}>
                <Ionicons name="checkmark-done-circle" size={48} color="#bdc3c7" />
                <Text style={styles.emptyStateText}>No tasks yet</Text>
              </View>
            )}
          />
        )}
      </View>
    </View>
  );

  return (
    <SafeAreaView style={styles.container}>
      {/* Header */}
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          <View style={styles.crBadge}>
            <Ionicons name="shield-checkmark" size={20} color="#ffffff" />
          </View>
          <View style={styles.headerTextContainer}>
            <Text style={styles.headerName}>{userName}</Text>
            <Text style={styles.headerRole}>Class Representative</Text>
          </View>
        </View>
        <View style={styles.headerRight}>
          <TouchableOpacity
            style={styles.iconButton}
            onPress={() => router.push('/notifications')}
          >
            <Ionicons name="notifications-outline" size={22} color="#ffffff" />
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.iconButton}
            onPress={handleLogout}
          >
            <Ionicons name="log-out-outline" size={20} color="#ffffff" />
          </TouchableOpacity>
        </View>
      </View>

      {/* Tab Bar */}
      <View style={styles.tabBar}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 12 }}>
          {[
            { id: 'overview', label: 'Overview', icon: 'home' },
            { id: 'tasks', label: 'To-Do Management', icon: 'list' }
          ].map(tab => (
            <TouchableOpacity
              key={tab.id}
              style={[
                styles.tab,
                activeTab === tab.id && styles.tabActive
              ]}
              onPress={() => setActiveTab(tab.id)}
            >
              <Ionicons
                name={tab.icon}
                size={16}
                color={activeTab === tab.id ? '#0f5f73' : '#7f8c8d'}
              />
              <Text style={[styles.tabLabel, activeTab === tab.id && styles.tabLabelActive]}>
                {tab.label}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      </View>

      {/* Tab Content */}
      {activeTab === 'overview' && renderOverviewTab()}
      {activeTab === 'tasks' && renderTasksTab()}
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#f8f9fa',
  },
  header: {
    backgroundColor: '#0f5f73',
    paddingVertical: 14,
    paddingHorizontal: 18,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    shadowColor: '#07292d',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.08,
    shadowRadius: 8,
    elevation: 6,
  },
  headerLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
  },
  crBadge: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.15)',
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 12,
  },
  headerTextContainer: {
    flex: 1,
  },
  headerName: {
    fontSize: 18,
    fontWeight: '700',
    color: '#ffffff',
  },
  headerRole: {
    fontSize: 11,
    color: '#e6f0f4',
    marginTop: 2,
    fontWeight: '600',
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  iconButton: {
    marginLeft: 12,
    padding: 8,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  tabBar: {
    backgroundColor: '#fff',
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#ecf0f1',
  },
  tab: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 10,
    marginHorizontal: 6,
    borderRadius: 20,
    backgroundColor: '#f8f9fa',
  },
  tabActive: {
    backgroundColor: '#d6eaf8',
  },
  tabLabel: {
    marginLeft: 8,
    fontSize: 14,
    fontWeight: '600',
    color: '#7f8c8d',
  },
  tabLabelActive: {
    color: '#0f5f73',
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingVertical: 20,
  },
  profileCard: {
    backgroundColor: '#ffffff',
    borderRadius: 14,
    padding: 16,
    marginBottom: 24,
    shadowColor: '#0b2228',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.06,
    shadowRadius: 8,
    elevation: 4,
  },
  profileHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 16,
  },
  profileAvatar: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: '#0f5f73',
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 12,
  },
  profileAvatarText: {
    fontSize: 24,
    fontWeight: '700',
    color: '#ffffff',
  },
  profileInfo: {
    flex: 1,
  },
  profileName: {
    fontSize: 18,
    fontWeight: '700',
    color: '#2c3e50',
    marginBottom: 4,
  },
  profileEmail: {
    fontSize: 13,
    color: '#7f8c8d',
  },
  profileDetails: {
    borderTopWidth: 1,
    borderTopColor: '#ecf0f1',
    paddingTop: 12,
  },
  profileDetailRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 8,
  },
  profileDetailText: {
    fontSize: 13,
    color: '#2c3e50',
    marginLeft: 8,
    fontWeight: '500',
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#2c3e50',
    marginBottom: 16,
  },
  menuGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
  },
  menuCard: {
    width: '48%',
    backgroundColor: '#ffffff',
    borderRadius: 14,
    paddingVertical: 18,
    paddingHorizontal: 12,
    marginBottom: 16,
    alignItems: 'center',
    borderWidth: 1,
    shadowColor: '#0b2228',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.06,
    shadowRadius: 10,
    elevation: 4,
  },
  card: {
    backgroundColor: '#ffffff',
    borderRadius: 14,
    padding: 16,
    marginBottom: 16,
    shadowColor: '#0b2228',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.06,
    shadowRadius: 8,
    elevation: 4,
  },
  statGrid: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    marginTop: 12,
  },
  statItem: {
    alignItems: 'center',
  },
  statNumber: {
    fontSize: 24,
    fontWeight: '700',
    color: '#2c3e50',
  },
  statGood: {
    color: '#2ecc71',
  },
  statWarning: {
    color: '#f39c12',
  },
  statLabel: {
    fontSize: 12,
    color: '#7f8c8d',
    marginTop: 4,
  },
  iconContainer: {
    width: 64,
    height: 64,
    borderRadius: 14,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 12,
  },
  cardTitleSmall: {
    fontSize: 14,
    fontWeight: '700',
    color: '#2c3e50',
    marginBottom: 6,
    textAlign: 'center',
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#2c3e50',
    marginBottom: 8,
  },
  cardDescription: {
    fontSize: 11,
    color: '#7f8c8d',
    textAlign: 'center',
    marginBottom: 10,
  },
  arrowContainer: {
    marginTop: 4,
  },
  infoSection: {
    marginTop: 8,
  },
  infoCard: {
    backgroundColor: '#d6eaf8',
    borderRadius: 12,
    padding: 16,
    flexDirection: 'row',
    alignItems: 'flex-start',
    borderLeftWidth: 4,
    borderLeftColor: '#3498db',
  },
  infoTextContainer: {
    flex: 1,
    marginLeft: 12,
  },
  infoTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#2c3e50',
    marginBottom: 4,
  },
  infoText: {
    fontSize: 12,
    color: '#2c3e50',
    lineHeight: 18,
  },
  // Task-related styles
  todoHeader: {
    backgroundColor: '#0f5f73',
    paddingVertical: 16,
    paddingHorizontal: 20,
  },
  todoHeaderTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  backButton: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  backText: {
    color: '#fff',
    fontSize: 16,
    marginLeft: 4,
    fontWeight: '600',
  },
  todoHeaderIcons: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.15)',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 16,
  },
  todoCountText: {
    color: '#fff',
    fontSize: 14,
    fontWeight: '700',
    marginLeft: 6,
  },
  todoHeaderText: {
    fontSize: 24,
    fontWeight: '700',
    color: '#fff',
  },
  todoListContainer: {
    flex: 1,
    backgroundColor: '#f8f9fa',
    paddingHorizontal: 16,
    paddingTop: 16,
  },
  centerContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingVertical: 40,
  },
  taskItemContainer: {
    backgroundColor: '#fff',
    borderRadius: 12,
    marginBottom: 12,
    padding: 14,
    flexDirection: 'row',
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 4,
    elevation: 2,
  },
  taskItemCompleted: {
    backgroundColor: '#f0f9ff',
  },
  taskItem: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  taskCheckmark: {
    marginRight: 12,
    marginTop: 2,
  },
  taskInfo: {
    flex: 1,
  },
  taskTitle: {
    fontSize: 16,
    fontWeight: '600',
    color: '#2c3e50',
    lineHeight: 22,
  },
  taskTitleCompleted: {
    textDecorationLine: 'line-through',
    color: '#95a5a6',
  },
  subTasksList: {
    marginTop: 10,
    paddingLeft: 8,
  },
  subTaskItem: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 6,
  },
  subTaskText: {
    fontSize: 14,
    color: '#555',
    marginLeft: 8,
    flex: 1,
  },
  emptyState: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 60,
  },
  emptyStateText: {
    fontSize: 16,
    color: '#95a5a6',
    marginTop: 16,
    textAlign: 'center',
  },
});

export default CRDashboard;
