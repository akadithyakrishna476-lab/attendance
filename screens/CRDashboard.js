import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useFocusEffect, useRouter } from 'expo-router';
import { signOut } from 'firebase/auth';
import { collection, collectionGroup, doc, getDoc, getDocs, onSnapshot, query, where } from 'firebase/firestore';
import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { auth, db } from '../firebase/firebaseConfig';
import { loadAcademicYear } from '../utils/academicYearManager';
import { getBatchAdvisors, resolveDeptCode } from '../utils/todoHelpers';



const CRDashboard = () => {
  const router = useRouter();
  const [crData, setCRData] = useState(null);
  const [userName, setUserName] = useState('Class Representative');
  const [tasks, setTasks] = useState([]);
  const [loadingTasks, setLoadingTasks] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);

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
          const updatedProfile = await syncCRProfileWithFirestore(authUid);
          await fetchAdvisorDetails(authUid, updatedProfile);
          if (updatedProfile) {
            setupTasksSubscription(updatedProfile.departmentId || updatedProfile.departmentName, updatedProfile.joiningYear, updatedProfile.departmentName);
          }
        }
      };
      refreshAll();
    }, [])
  );

  const fetchAdvisorDetails = async (uid, currentProfile) => {
    try {
      // Robust lookup pattern from DueList
      const years = ['year1', 'year2', 'year3', 'year4', 'year_1', 'year_2', 'year_3', 'year_4'];
      const departments = ['CSE', 'IT', 'ECE', 'EEE', 'MECH', 'CIVIL', 'AIDS'];
      const currentEmail = auth.currentUser?.email?.toLowerCase().trim();

      let foundCRData = null;
      for (const y of years) {
        for (const d of departments) {
          try {
            const crRef = collection(db, 'classrepresentative', y, `department_${d}`);
            let snapshot = await getDocs(query(crRef, where('authUid', '==', uid)));
            if (snapshot.empty && currentEmail) {
              snapshot = await getDocs(query(crRef, where('email', '==', currentEmail)));
            }
            if (!snapshot.empty) {
              foundCRData = snapshot.docs[0].data();
              console.log(`[CRDashboard] Found authoritative Rep link in ${y}/${d}`);
              break;
            }
          } catch (e) { continue; }
        }
        if (foundCRData) break;
      }

      if (foundCRData) {
        const joiningYear = foundCRData.joiningYear || foundCRData.year;
        const departmentId = foundCRData.departmentId || foundCRData.departmentName || foundCRData.department;
        const departmentNameStr = foundCRData.departmentName || foundCRData.department || '';

        const advisors = await getBatchAdvisors(joiningYear, departmentId, departmentNameStr);
        if (advisors.length > 0) {
          const adNames = advisors.map(a => a.name).join(', ');
          setCRData(prev => {
            const newData = { ...prev, advisorName: adNames, advisors: advisors };
            AsyncStorage.setItem('crData', JSON.stringify(newData)).catch(() => { });
            return newData;
          });

          setupTasksSubscription(departmentId, joiningYear, departmentNameStr);
          return;
        }
      }

      // Fallback to basic profile sync if lookup fails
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

      let updatedCRData = null;
      if (authUid) {
        updatedCRData = await syncCRProfileWithFirestore(authUid);
      }

      const currentData = updatedCRData || (storedCRData ? JSON.parse(storedCRData) : null);
      if (currentData?.studentId && currentData?.departmentId) {
        await fetchCurrentYearFromFirestore(currentData.studentId, currentData.departmentId);
      }

      if (currentData) {
        await syncWithAdvisor(currentData);
      }
    } catch (error) {
      console.error('Error loading CR data:', error);
    }
  };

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
          joiningYear: liveJoiningYear || 2023,
          departmentId: userData.departmentId || userData.departmentCode,
          departmentName: liveDeptName,
          studentId: userData.studentId || userData.linkedStudentId,
        };

        setCRData(prev => ({
          ...prev,
          ...updatedData,
          advisorName: updatedData.advisorName || prev?.advisorName
        }));
        setUserName(userData.name || 'Class Representative');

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

  const syncWithAdvisor = async (crProfile) => {
    if (!crProfile || (!crProfile.joiningYear && !crProfile.currentYear) || !crProfile.departmentId) return;

    try {
      const { joiningYear, departmentId, studentId, name, departmentName } = crProfile;
      const targetYearStr = (parseInt(joiningYear) || joiningYear)?.toString();
      const deptCode = (departmentId || '').toUpperCase().trim();
      const deptNameStr = (departmentName || '').toUpperCase().trim();

      const advisors = await getBatchAdvisors(joiningYear, departmentId, departmentName);
      if (advisors.length > 0) {
        const adNames = advisors.map(a => a.name).join(', ');
        setCRData(prev => ({ ...prev, advisorName: adNames, advisors: advisors }));
      }
    } catch (e) {
      console.error('[CRDashboard] Advisor sync error:', e);
    }
  };

  const fetchCurrentYearFromFirestore = async (studentId, departmentId) => {
    if (!studentId || !departmentId) return;
    try {
      const years = ['year_1', 'year_2', 'year_3', 'year_4'];
      for (const year of years) {
        const crRef = collection(db, 'classrepresentative', year, `department_${departmentId}`);
        const q = query(crRef, where('studentId', '==', studentId));
        const snapshot = await getDocs(q);
        if (!snapshot.empty) {
          const yearNum = parseInt(year.replace('year_', ''), 10) || 1;
          setCRData(prev => ({ ...prev, currentYear: yearNum }));
          break;
        }
      }
    } catch (error) {
      console.error('Error loading current year:', error);
    }
  };

  const setupTasksSubscription = (dept, year, deptNameContext = '') => {
    if (!dept || !year) {
      console.warn('[CRDashboard] Missing dept or year for subscription');
      return;
    }

    const resolvedDept = resolveDeptCode(dept, deptNameContext);
    const yearStr = year.toString();

    console.log(`[CRDashboard] Subscribing to unified tasks: todo/${resolvedDept}/${yearStr}`);

    const q = collection(db, 'todo', resolvedDept, yearStr);

    setLoadingTasks(true);
    const unsubscribe = onSnapshot(q, (snapshot) => {
      const taskList = snapshot.docs.map(doc => ({
        id: doc.id,
        ...doc.data(),
        status: doc.data().status || (doc.data().completed ? 'completed' : 'pending')
      }));
      console.log('[CRDashboard] Received dashboard tasks:', taskList.length);
      setTasks(taskList);
      setLoadingTasks(false);
    }, (error) => {
      console.error('[CRDashboard] Task subscription error:', error);
      setLoadingTasks(false);
    });

    return unsubscribe;
  };

  const normalizeRole = (value) => (value || '').toString().toLowerCase().trim();
  const normalizeYear = (value) => {
    const s = String(value || '').toLowerCase().trim();
    if (s === 'all' || !s) return s;
    return s.replace(/[^0-9a-z]/g, '').replace('year', '');
  };

  const getCanonicalRole = (role) => {
    const r = normalizeRole(role);
    if (['class_representative', 'representative', 'cr', 'rep', 'class representative'].includes(r)) return 'rep';
    if (['faculty', 'teacher', 'staff', 'instructor'].includes(r)) return 'faculty';
    return r;
  };

  useEffect(() => {
    const user = auth.currentUser;
    if (!user || !crData?.currentYear) return undefined;

    const userYearStr = normalizeYear(crData.currentYear);

    const q = query(
      collection(db, 'notifications'),
      where('read', '==', false)
    );

    const unsubscribe = onSnapshot(q, (snap) => {
      const unread = snap.docs.filter((d) => {
        const data = d.data();

        // Role match
        const recipientRoleCanonical = getCanonicalRole(data.recipientRole);
        if (recipientRoleCanonical !== 'rep' && data.recipient !== 'all') return false;

        // Year match
        const notificationYearStr = normalizeYear(data.targetYear);
        if (notificationYearStr && notificationYearStr !== 'all' && notificationYearStr !== userYearStr) {
          return false;
        }

        // Deletion check
        if (data.deletedByUids && Array.isArray(data.deletedByUids) && data.deletedByUids.includes(user.uid)) {
          return false;
        }
        return true;
      });
      setUnreadCount(unread.length);
    });

    return () => unsubscribe();
  }, [crData?.currentYear]);

  const handleLogout = () => {
    Alert.alert('Logout', 'Are you sure?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Logout',
        style: 'destructive',
        onPress: async () => {
          await signOut(auth);
          await AsyncStorage.clear();
          router.replace('/role-select');
        },
      },
    ]);
  };

  const menuItems = [
    { title: 'Attendance', icon: 'checkbox', color: '#2f6f44', screen: '/attendance-management', description: 'Mark attendance' },
    { title: 'Timetable', icon: 'calendar', color: '#5b3f72', screen: '/timetable', description: 'View class schedule' },
    { title: 'Announcements', icon: 'megaphone', color: '#b56a2b', screen: { pathname: '/send-announcement', params: { mode: 'view' } }, description: 'View announcements' },
    { title: 'To-Do List', icon: 'checkmark-circle', color: '#16a085', screen: '/todo-list', description: 'Manage tasks' },
    { title: 'Password Sharing', icon: 'key', color: '#1f6feb', screen: '/password-sharing', description: 'Share temp passwords' },
    { title: 'Task Assignments', icon: 'clipboard', color: '#e67e22', screen: '/cr-task-assignment', description: 'View assigned tasks' },
    { title: 'Due List', icon: 'receipt', color: '#2c7fb8', screen: '/cr-due-list', description: 'View dues status' },
  ];

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          <View style={styles.crBadge}>
            <Ionicons name="shield-checkmark" size={20} color="#ffffff" />
          </View>
          <View>
            <Text style={styles.headerName}>{userName}</Text>
            <Text style={styles.headerRole}>Class Representative</Text>
          </View>
        </View>
        <View style={styles.headerRight}>
          <TouchableOpacity style={styles.iconButton} onPress={() => router.push('/notifications')}>
            <View>
              <Ionicons name="notifications-outline" size={22} color="#ffffff" />
              {unreadCount > 0 && (
                <View style={styles.badge}>
                  <Text style={styles.badgeText}>{unreadCount > 9 ? '9+' : unreadCount}</Text>
                </View>
              )}
            </View>
          </TouchableOpacity>
          <TouchableOpacity style={styles.iconButton} onPress={handleLogout}>
            <Ionicons name="log-out-outline" size={20} color="#ffffff" />
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView contentContainerStyle={styles.scrollContent}>
        {crData && (
          <View style={styles.profileCard}>
            <View style={styles.profileHeader}>
              <View style={styles.profileAvatar}>
                <Text style={styles.profileAvatarText}>{crData.name?.charAt(0) || 'C'}</Text>
              </View>
              <View>
                <Text style={styles.profileName}>{crData.name}</Text>
                <Text style={styles.profileEmail}>{crData.email}</Text>
              </View>
            </View>
            <View style={styles.profileDetails}>
              <View style={styles.detailRow}>
                <Ionicons name="school-outline" size={16} color="#7f8c8d" />
                <Text style={styles.detailText}>Year: {crData.joiningYear} Batch</Text>
              </View>
              <View style={styles.detailRow}>
                <Ionicons name="business-outline" size={16} color="#7f8c8d" />
                <Text style={styles.detailText}>Dept: {crData.departmentName || crData.departmentId}</Text>
              </View>
              <View style={styles.detailRow}>
                <Ionicons name="person-outline" size={16} color="#7f8c8d" />
                <Text style={styles.detailText}>Advisor: {crData.advisorName || 'Not assigned'}</Text>
              </View>
            </View>
          </View>
        )}

        {/* Minimal Task Summary */}
        <View style={styles.summaryStats}>
          <View style={styles.statBox}>
            <Text style={styles.statVal}>{tasks.length}</Text>
            <Text style={styles.statLab}>Total</Text>
          </View>
          <View style={styles.statBox}>
            <Text style={[styles.statVal, { color: '#27ae60' }]}>
              {tasks.filter(t => t.status === 'completed').length}
            </Text>
            <Text style={styles.statLab}>Done</Text>
          </View>
          <View style={styles.statBox}>
            <Text style={[styles.statVal, { color: '#e67e22' }]}>
              {tasks.filter(t => t.status === 'pending').length}
            </Text>
            <Text style={styles.statLab}>Pending</Text>
          </View>
        </View>

        <Text style={styles.sectionTitle}>Quick Access</Text>
        <View style={styles.menuGrid}>
          {menuItems.map((item, idx) => (
            <TouchableOpacity
              key={idx}
              style={[styles.menuCard, { borderColor: item.color + '22' }]}
              onPress={() => router.push(item.screen)}
            >
              <View style={[styles.iconBox, { backgroundColor: item.color + '15' }]}>
                <Ionicons name={item.icon} size={30} color={item.color} />
              </View>
              <Text style={styles.menuTitle}>{item.title}</Text>
              <Text style={styles.menuDesc}>{item.description}</Text>
            </TouchableOpacity>
          ))}
        </View>

        <View style={styles.infoBox}>
          <Ionicons name="information-circle-outline" size={24} color="#3498db" />
          <Text style={styles.infoText}>Coordination between students and faculty.</Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f8f9fa' },
  header: {
    backgroundColor: '#0f5f73',
    padding: 18,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    elevation: 4,
  },
  headerLeft: { flexDirection: 'row', alignItems: 'center' },
  crBadge: {
    width: 36, height: 36, borderRadius: 18,
    backgroundColor: 'rgba(255,255,255,0.2)',
    justifyContent: 'center', alignItems: 'center', marginRight: 10,
  },
  headerName: { fontSize: 18, fontWeight: '700', color: '#fff' },
  headerRole: { fontSize: 11, color: '#e6f0f4' },
  headerRight: { flexDirection: 'row' },
  iconButton: { marginLeft: 10, padding: 8, borderRadius: 8, backgroundColor: 'rgba(255,255,255,0.1)' },
  scrollContent: { padding: 16 },
  profileCard: {
    backgroundColor: '#fff', borderRadius: 12, padding: 16, marginBottom: 20,
    shadowColor: '#000', shadowOpacity: 0.05, shadowRadius: 5, elevation: 2,
  },
  profileHeader: { flexDirection: 'row', alignItems: 'center', marginBottom: 12 },
  profileAvatar: {
    width: 50, height: 50, borderRadius: 25,
    backgroundColor: '#0f5f73', justifyContent: 'center', alignItems: 'center', marginRight: 12,
  },
  profileAvatarText: { color: '#fff', fontSize: 20, fontWeight: '700' },
  profileName: { fontSize: 17, fontWeight: '700', color: '#2c3e50' },
  profileEmail: { fontSize: 12, color: '#7f8c8d' },
  profileDetails: { borderTopWidth: 1, borderTopColor: '#f1f1f1', paddingTop: 10 },
  detailRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 6 },
  detailText: { fontSize: 13, color: '#2c3e50', marginLeft: 8 },
  sectionTitle: { fontSize: 16, fontWeight: '700', color: '#2c3e50', marginBottom: 12 },
  menuGrid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' },
  menuCard: {
    width: '48%', backgroundColor: '#fff', borderRadius: 12, padding: 16,
    marginBottom: 16, alignItems: 'center', borderWidth: 1,
  },
  iconBox: { width: 56, height: 56, borderRadius: 12, justifyContent: 'center', alignItems: 'center', marginBottom: 10 },
  menuTitle: { fontSize: 14, fontWeight: '700', color: '#2c3e50', marginBottom: 4 },
  menuDesc: { fontSize: 10, color: '#7f8c8d', textAlign: 'center' },
  infoBox: {
    backgroundColor: '#e3f2fd', borderRadius: 10, padding: 12,
    flexDirection: 'row', alignItems: 'center', borderLeftWidth: 4, borderLeftColor: '#3498db',
  },
  infoText: { fontSize: 12, color: '#2c3e50', marginLeft: 10, flex: 1 },
  summaryStats: {
    flexDirection: 'row',
    backgroundColor: '#fff',
    borderRadius: 12,
    padding: 15,
    marginBottom: 20,
    justifyContent: 'space-around',
    elevation: 2,
    shadowColor: '#000',
    shadowOpacity: 0.05,
    shadowRadius: 5,
  },
  statBox: { alignItems: 'center' },
  statVal: { fontSize: 20, fontWeight: '700', color: '#2c3e50' },
  statLab: { fontSize: 10, color: '#7f8c8d', marginTop: 2, textTransform: 'uppercase', letterSpacing: 0.5 },
  badge: {
    position: 'absolute',
    right: -6,
    top: -6,
    backgroundColor: '#e74c3c',
    borderRadius: 9,
    width: 18,
    height: 18,
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 1.5,
    borderColor: '#0f5f73',
  },
  badgeText: {
    color: '#ffffff',
    fontSize: 9,
    fontWeight: '800',
  },
});

export default CRDashboard;
