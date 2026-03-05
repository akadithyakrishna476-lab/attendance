import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useFocusEffect, useRouter } from 'expo-router';
import {
  collection,
  collectionGroup,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  orderBy,
  query,
  where,
  deleteDoc,
  writeBatch,
  serverTimestamp,
} from 'firebase/firestore';
import { useCallback, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Modal,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { auth, db } from '../firebase/firebaseConfig';
import {
  fetchClassStudents,
  formatDate,
  getAbsentRollNumbers,
  getCurrentDayName,
  getTodayDateString,
  submitAttendance,
  updateAttendance,
} from '../utils/attendanceHelpers';

// ---------------------------------------------------------------------------
// Rep Attendance Dashboard  –  Single-screen, tab-based layout
//
// 1. Auto-detects date, day, department, batch from logged-in rep
// 2. Fetches timetable for the day → renders dynamic Period tabs
// 3. Selecting a tab loads that period's students (all default Present)
// 4. Live Present / Absent counters
// 5. Submit → faculty selection modal → saves with status: "pending"
// 6. Submitted periods are locked (shown with status badge)
// ---------------------------------------------------------------------------

const RepAttendanceDashboard = () => {
  const router = useRouter();

  // Loading / refresh
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Rep info
  const [repInfo, setRepInfo] = useState(null);
  const [todayDate, setTodayDate] = useState('');
  const [currentDay, setCurrentDay] = useState('');

  // Timetable – drives the Period tabs
  const [periods, setPeriods] = useState([]); // sorted timetable slots
  const [selectedPeriod, setSelectedPeriod] = useState(null);

  // Submission status (real-time)
  const [submittedMap, setSubmittedMap] = useState(new Map());

  // Students for the selected period
  const [students, setStudents] = useState([]);
  const [studentAttendance, setStudentAttendance] = useState({});
  const [loadingStudents, setLoadingStudents] = useState(false);

  const [showFacultyModal, setShowFacultyModal] = useState(false);
  const [facultyList, setFacultyList] = useState([]);
  const [selectedFaculty, setSelectedFaculty] = useState(null);

  // ── helpers ──────────────────────────────────────────────────────────────
  const normalizeYear = (year) => {
    if (!year) return 'Year 1';
    const str = String(year).toLowerCase();
    if (str.includes('1') || str === 'first') return 'Year 1';
    if (str.includes('2') || str === 'second') return 'Year 2';
    if (str.includes('3') || str === 'third') return 'Year 3';
    if (str.includes('4') || str === 'fourth') return 'Year 4';
    return 'Year 1';
  };

  // ── load dashboard ───────────────────────────────────────────────────────
  const loadDashboard = async () => {
    try {
      setLoading(true);
      const user = auth.currentUser;
      if (!user) {
        Alert.alert('Error', 'Please login first');
        router.back();
        return null;
      }

      const userDoc = await getDoc(doc(db, 'users', user.uid));
      if (!userDoc.exists()) {
        Alert.alert('Error', 'User data not found');
        router.back();
        return null;
      }

      const userData = userDoc.data();
      const deptCode = userData.departmentCode || userData.departmentId || '';

      let year = normalizeYear(userData.year || userData.currentYear);
      let joiningYear =
        userData.joiningYear || new Date().getFullYear().toString();

      // NEW: Fetch correct joiningYear and yearLevel directly from students collection
      try {
        const email = user.email?.toLowerCase().trim();
        if (email) {
          const studentsRef = collectionGroup(db, 'students');
          const studentQuery = query(studentsRef, where('email', '==', email));
          const studentSnap = await getDocs(studentQuery);

          if (!studentSnap.empty) {
            // Priority: docs in the exact students/yearX/departments layout, and isRepresentative === true
            let validDocs = studentSnap.docs.filter((d) => d.ref.path.startsWith('students/year'));
            if (validDocs.length === 0) validDocs = studentSnap.docs;

            const repDoc = validDocs.find((d) => d.data().isRepresentative) || validDocs[0];
            const studentData = repDoc.data();

            const studentYear = parseInt(studentData.currentYear || studentData.year_level || 0, 10);
            const studentJoiningYear = parseInt(studentData.joiningYear, 10);
            const pathYearMatch = repDoc.ref.path.match(/year(\d)/);
            const pathYear = pathYearMatch ? parseInt(pathYearMatch[1], 10) : 0;
            const resolvedYearId = pathYearMatch ? pathYearMatch[0] : (studentYear ? `year${studentYear}` : 'year1');

            const confirmedYear = studentYear || pathYear;
            if (confirmedYear) {
              year = `Year ${confirmedYear}`;
            }
            if (studentJoiningYear && !isNaN(studentJoiningYear)) {
              joiningYear = studentJoiningYear;
            }

            // Attach yearId to userData for the repData object
            userData.yearId = resolvedYearId;
          }
        }
      } catch (e) {
        console.warn('Student record cross-reference failed:', e.message);
      }

      const repData = {
        uid: user.uid,
        name: userData.name || user.email,
        email: user.email,
        departmentCode: deptCode,
        year,
        joiningYear,
        yearId: userData.yearId || 'year1', // Default to year1 if all resolutions fail
      };

      await AsyncStorage.setItem('repInfo', JSON.stringify(repData));
      setRepInfo(repData);

      const date = getTodayDateString();
      const day = getCurrentDayName();
      setTodayDate(date);
      setCurrentDay(day);

      // Fetch timetable
      const timetableSlots = await fetchTimetable(deptCode, year, day);

      // Pre-load faculties for when user submits
      if (timetableSlots.length >= 0) {
        await loadClassFaculties(deptCode, year);
      }

      // Listen for submissions
      return listenForSubmissions(date, deptCode, repData.yearId, repData.joiningYear);
    } catch (err) {
      console.error('Error loading dashboard:', err);
      Alert.alert('Error', 'Failed to load attendance dashboard');
    } finally {
      setLoading(false);
    }
    return null;
  };

  const fetchTimetable = async (deptCode, year, dayName) => {
    try {
      let slots = [];
      if (dayName !== 'Sunday') {
        const q = query(
          collectionGroup(db, 'slots'),
          where('department', '==', deptCode),
          where('year', '==', year),
          where('day', '==', dayName),
        );

        const snapshot = await getDocs(q);
        slots = snapshot.docs.map((d) => ({
          id: d.id,
          ...d.data(),
        }));
      }

      // Generate 6 fixed periods
      const allPeriods = [];
      for (let i = 1; i <= 6; i++) {
        const slot = slots.find((s) => s.periodNumber === i);
        if (slot) {
          allPeriods.push(slot);
        } else {
          allPeriods.push({
            id: `period - ${i} `,
            periodNumber: i,
            subjectName: 'Class',
            subjectCode: 'N/A',
            facultyName: 'TBA',
          });
        }
      }

      setPeriods(allPeriods);
      return allPeriods;
    } catch (err) {
      console.error('Error fetching timetable:', err);
      const fallbackPeriods = Array.from({ length: 6 }, (_, i) => ({
        id: `period - ${i + 1} `,
        periodNumber: i + 1,
        subjectName: 'Class',
        subjectCode: 'N/A',
        facultyName: 'TBA',
      }));
      setPeriods(fallbackPeriods);
      return fallbackPeriods;
    }
  };

  // ── real-time submission listener ────────────────────────────────────────
  const listenForSubmissions = (date, deptCode, yearId, batch) => {
    try {
      const attendanceRef = collection(db, 'attendance');
      const q = query(
        attendanceRef,
        where('date', '==', date),
        where('department', '==', deptCode),
        // Filter by batch/year to show only relevant submissions for this rep
        where('batch', '==', batch)
      );

      return onSnapshot(q, (snapshot) => {
        const map = new Map();
        snapshot.docs.forEach((d) => {
          const data = d.data();
          // Adjust key to match the structure used in handlePeriodPress
          const key = `${data.period} -${data.subjectCode || 'N/A'} `;
          map.set(key, { id: d.id, ...data });
        });
        setSubmittedMap(map);
      });
    } catch (err) {
      console.error('Error listening for submissions:', err);
      return null;
    }
  };

  // ── load students ────────────────────────────────────────────────────────
  const loadStudents = async (deptCode, joinYear, initialAttendance = null) => {
    try {
      setLoadingStudents(true);

      const yearId = repInfo?.yearId || 'year1';
      const deptStudentsPath = `students/${yearId}/departments/${deptCode}/students`;

      // Fetch students strictly from this specific cohort path ordered by rollNumber
      const q = query(
        collection(db, deptStudentsPath),
        orderBy('rollNumber', 'asc')
      );
      const snapshot = await getDocs(q);

      if (snapshot.empty) {
        console.warn(`No students found in exact path ${deptStudentsPath}`);
      }

      const list = snapshot.docs.map((d) => ({
        id: d.id,
        uid: d.id,
        name: d.data().name || d.data().studentName || '',
        rollNumber: d.data().rollNumber || d.data().rollNo || '',
        ...d.data(),
      }));

      // Robust numeric sorting as a second pass/fallback
      list.sort((a, b) => {
        const numA = parseInt(a.rollNumber, 10);
        const numB = parseInt(b.rollNumber, 10);
        if (!isNaN(numA) && !isNaN(numB)) {
          return numA - numB;
        }
        return (a.rollNumber || '').localeCompare(b.rollNumber || '');
      });
      setStudents(list);

      // Initialization logic: 
      // Only set "all present" if we are NOT editing a rejected record.
      if (initialAttendance) {
        setStudentAttendance(initialAttendance);
      } else {
        const att = {};
        list.forEach((s) => {
          att[s.uid] = {
            status: 'present',
            studentName: s.name,
            rollNumber: s.rollNumber,
          };
        });
        setStudentAttendance(att);
      }
    } catch (err) {
      console.error('Error fetching students:', err);
    } finally {
      setLoadingStudents(false);
    }
  };

  // ── load faculties ───────────────────────────────────────────────────────
  const loadClassFaculties = async (deptCode, year) => {
    try {
      const q = query(
        collectionGroup(db, 'slots'),
        where('department', '==', deptCode),
        where('year', '==', year)
      );
      const snapshot = await getDocs(q);
      const facultyMap = new Map();
      snapshot.docs.forEach((d) => {
        const data = d.data();
        if (data.facultyId && data.facultyName && data.subjectName) {
          const key = `${data.facultyId}_${data.subjectName}`;
          if (!facultyMap.has(key)) {
            facultyMap.set(key, {
              id: data.facultyId,
              name: data.facultyName,
              subjectName: data.subjectName
            });
          }
        }
      });
      const list = Array.from(facultyMap.values()).sort((a, b) => (a.name || '').localeCompare(b.name || ''));
      setFacultyList(list);
    } catch (err) {
      console.error('Error fetching class faculties:', err);
    }
  };

  // ── focus effect ─────────────────────────────────────────────────────────
  useFocusEffect(
    useCallback(() => {
      let unsub = null;
      const init = async () => {
        unsub = await loadDashboard();
      };
      init();
      return () => {
        if (unsub) unsub();
      };
    }, []),
  );

  // ── refresh ──────────────────────────────────────────────────────────────
  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      if (repInfo) {
        await fetchTimetable(repInfo.departmentCode, repInfo.year, currentDay);
      }
    } finally {
      setRefreshing(false);
    }
  }, [repInfo, currentDay]);

  // ── period tab press ─────────────────────────────────────────────────────
  const handlePeriodPress = (period) => {
    const key = `${period.periodNumber} -${period.subjectCode} `;
    const status = submittedMap.get(key);

    let initialAttendance = null;
    if (status) {
      // Load saved attendance for any submitted status (pending, approved, or rejected)
      const att = {};
      if (Array.isArray(status.studentAttendance)) {
        status.studentAttendance.forEach((s) => {
          att[s.studentId] = {
            rollNumber: s.rollNumber,
            studentName: s.studentName,
            status: s.status,
            isPresent: s.status === 'present',
          };
        });
      }
      initialAttendance = att;

      // Only allow editing if the status is "rejected"
      if (status.status === 'rejected') {
        setEditingDocId(status.id);
      } else {
        setEditingDocId(null);
      }
    } else {
      setEditingDocId(null);
    }

    setSelectedPeriod(period);
    setSelectedFaculty(null);

    if (repInfo) {
      setTimeout(() => {
        loadStudents(repInfo.departmentCode, repInfo.joiningYear, initialAttendance);
      }, 0);
    }
  };

  // ── toggle attendance ────────────────────────────────────────────────────
  const toggleAttendance = (uid) => {
    if (isCurrentPeriodLocked) return;
    setStudentAttendance((prev) => ({
      ...prev,
      [uid]: {
        ...prev[uid],
        status: prev[uid]?.status === 'present' ? 'absent' : 'present',
      },
    }));
  };

  const [historyModalVisible, setHistoryModalVisible] = useState(false);
  const [historyRecords, setHistoryRecords] = useState([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [editingDocId, setEditingDocId] = useState(null);

  // ── fetch history ────────────────────────────────────────────────────────
  const fetchHistory = async () => {
    try {
      setLoadingHistory(true);
      const attendanceRef = collection(db, 'attendance');
      const q = query(
        attendanceRef,
        where('department', '==', repInfo.departmentCode),
        where('batch', '==', repInfo.joiningYear),
        orderBy('date', 'desc')
      );

      const snap = await getDocs(q);
      const records = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      setHistoryRecords(records);
      setHistoryModalVisible(true);
    } catch (err) {
      console.error('Error fetching history:', err);
      Alert.alert('Error', 'Failed to load attendance history');
    } finally {
      setLoadingHistory(false);
    }
  };

  const handleDeleteHistoryItem = async (id, status) => {

    Alert.alert(
      'Confirm Delete',
      'Are you sure you want to delete this attendance record?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            try {
              await deleteDoc(doc(db, 'attendance', id));
              setHistoryRecords((prev) => prev.filter((item) => item.id !== id));
            } catch (err) {
              console.error('Error deleting record:', err);
              Alert.alert('Error', 'Failed to delete record');
            }
          },
        },
      ]
    );
  };

  const handleDeleteAllHistory = async () => {
    const deletableRecords = historyRecords;

    if (deletableRecords.length === 0) {
      Alert.alert('Info', 'There are no deletable records (pending or rejected) in history.');
      return;
    }

    Alert.alert(
      'Delete All History',
      `Are you sure you want to delete all ${deletableRecords.length} records? This action cannot be undone.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete All',
          style: 'destructive',
          onPress: async () => {
            try {
              const batch = writeBatch(db);
              deletableRecords.forEach((record) => {
                batch.delete(doc(db, 'attendance', record.id));
              });
              await batch.commit();
              setHistoryRecords([]);
              Alert.alert('Success', 'History cleared completely');
            } catch (err) {
              console.error('Error deleting all records:', err);
              Alert.alert('Error', 'Failed to clear history');
            }
          },
        },
      ]
    );
  };

  // ── counts ───────────────────────────────────────────────────────────────
  const presentCount = Object.values(studentAttendance).filter(
    (s) => s.status === 'present',
  ).length;
  const absentCount = Object.values(studentAttendance).filter(
    (s) => s.status === 'absent',
  ).length;
  const totalCount = presentCount + absentCount;

  const selectFaculty = (faculty) => {
    setSelectedFaculty(faculty);
  };




  // ── submit ───────────────────────────────────────────────────────────────
  const handleSubmitPress = () => {
    if (!selectedPeriod) {
      Alert.alert('Error', 'Please select a period first');
      return;
    }

    // Check for sequential submission
    // Get all periods that come before the selected one in the timetable
    const previousUnsubmitted = periods
      .filter((p) => p.periodNumber < selectedPeriod.periodNumber)
      .filter((p) => {
        const key = `${p.periodNumber} -${p.subjectCode} `;
        return !submittedMap.has(key);
      });

    if (previousUnsubmitted.length > 0) {
      Alert.alert(
        'Submission Order',
        'Please submit previous period attendance first.'
      );
      return;
    }

    if (totalCount === 0) {
      Alert.alert('Error', 'No students found');
      return;
    }
    setShowFacultyModal(true);
  };

  const confirmSubmit = async () => {
    if (!selectedFaculty) {
      Alert.alert('Select Faculty', 'Please select a faculty before submitting');
      return;
    }

    try {
      setSubmitting(true);

      const attendanceData = {
        facultyId: selectedFaculty.id,
        facultyName: selectedFaculty.name,
        subjectName: selectedFaculty.subjectName || selectedPeriod.subjectName || 'Unknown',
        date: todayDate,
        period: selectedPeriod.periodNumber || 0,
        academicYear: repInfo.year,
        department: repInfo.departmentCode,
        batch: repInfo.joiningYear,
        studentAttendance: Object.entries(studentAttendance).map(([uid, data]) => ({
          studentId: uid,
          ...data,
          isPresent: data.status === 'present'
        })),
        status: 'pending',
        rejectionReason: '', // Clear previous rejection reason if any
        submittedBy: repInfo.uid,
        submittedByName: repInfo.name,
        presentCount,
        absentCount,
        totalCount,
        attendancePercentage:
          totalCount > 0
            ? ((presentCount / totalCount) * 100).toFixed(1)
            : '0',
      };

      if (editingDocId) {
        await updateAttendance(editingDocId, attendanceData);
        setEditingDocId(null);
      } else {
        await submitAttendance(attendanceData);
      }

      setShowFacultyModal(false);
      setSelectedFaculty(null);

      Alert.alert('Success', 'Attendance submitted for faculty approval');
    } catch (err) {
      console.error('Error submitting:', err);
      Alert.alert('Error', 'Failed to submit attendance: ' + err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleMarkFreeHour = () => {
    if (!selectedPeriod) return;

    // Check for sequential order first
    const previousUnsubmitted = periods
      .filter((p) => p.periodNumber < selectedPeriod.periodNumber)
      .filter((p) => {
        const key = `${p.periodNumber} -${p.subjectCode} `;
        return !submittedMap.has(key);
      });

    if (previousUnsubmitted.length > 0) {
      Alert.alert(
        'Submission Order',
        'Please complete previous periods (Attendance or Free Hour) first.'
      );
      return;
    }

    Alert.confirm = Alert.alert(
      'Mark as Free Hour',
      `Are you sure you want to mark Period ${selectedPeriod.periodNumber} as a Free Hour? This will lock the period.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Confirm',
          onPress: async () => {
            try {
              setSubmitting(true);
              const freeHourData = {
                facultyId: 'FREE_HOUR',
                facultyName: 'N/A',
                subjectName: 'Free Hour',
                subjectCode: selectedPeriod.subjectCode || 'N/A',
                date: todayDate,
                period: selectedPeriod.periodNumber || 0,
                academicYear: repInfo.year,
                department: repInfo.departmentCode,
                batch: repInfo.joiningYear,
                studentAttendance: [], // No students for free hour
                status: 'free',
                submittedBy: repInfo.uid,
                submittedByName: repInfo.name,
                submittedAt: serverTimestamp(),
              };

              await submitAttendance(freeHourData);
              Alert.alert('Success', `Period ${selectedPeriod.periodNumber} marked as Free Hour.`);
            } catch (err) {
              console.error('Error marking free hour:', err);
              Alert.alert('Error', 'Failed to mark free hour');
            } finally {
              setSubmitting(false);
            }
          },
        },
      ]
    );
  };

  // ── status helpers ───────────────────────────────────────────────────────
  const getStatus = (period) => {
    const key = `${period.periodNumber} -${period.subjectCode} `;
    return submittedMap.get(key) || null;
  };

  const isPeriodLocked = (period) => {
    const status = getStatus(period);
    if (!status) return false;
    // Only rejected records are editable
    return status.status !== 'rejected';
  };


  // ── loading ──────────────────────────────────────────────────────────────
  if (loading) {
    return (
      <SafeAreaView style={styles.container}>
        <View style={styles.center}>
          <ActivityIndicator size="large" color="#0f5f73" />
          <Text style={styles.loadingText}>Loading attendance…</Text>
        </View>
      </SafeAreaView>
    );
  }

  if (!repInfo) {
    return (
      <SafeAreaView style={styles.container}>
        <View style={styles.center}>
          <Text style={styles.errorText}>Failed to load Rep info</Text>
          <TouchableOpacity style={styles.retryBtn} onPress={loadDashboard}>
            <Text style={styles.retryText}>Retry</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  const isCurrentPeriodLocked = selectedPeriod
    ? isPeriodLocked(selectedPeriod)
    : false;

  // ── render ───────────────────────────────────────────────────────────────
  return (
    <SafeAreaView style={styles.container}>
      {/* ─── Header ─────────────────────────────────────────────────── */}
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backBtn}>
          <Ionicons name="arrow-back" size={24} color="#fff" />
        </TouchableOpacity>
        <View style={styles.headerContent}>
          <Text style={styles.headerTitle}>Attendance</Text>
          <Text style={styles.headerSub}>
            {currentDay}, {todayDate}
          </Text>
        </View>
        <TouchableOpacity onPress={fetchHistory} style={styles.historyBtn}>
          <Ionicons name="time-outline" size={24} color="#fff" />
        </TouchableOpacity>
      </View>

      {/* ─── Info bar ───────────────────────────────────────────────── */}
      <View style={styles.infoBar}>
        <View style={styles.infoBadge}>
          <Text style={styles.infoBadgeText}>
            {repInfo.departmentCode} — {repInfo.year}
          </Text>
        </View>
        <Text style={styles.infoName}>{repInfo.name}</Text>
      </View>

      {/* ─── Period Tabs ────────────────────────────────────────────── */}
      <View style={styles.tabContainer}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.tabScroll}
        >
          {periods.map((period) => {
            const isSelected = selectedPeriod?.id === period.id;
            const status = getStatus(period);
            const locked = !!status;

            return (
              <TouchableOpacity
                key={period.id}
                style={[
                  styles.tab,
                  isSelected && styles.tabSelected,
                  locked && styles.tabLocked,
                ]}
                onPress={() => handlePeriodPress(period)}
                activeOpacity={0.7}
              >
                <Text
                  style={[
                    styles.tabText,
                    isSelected && styles.tabTextSelected,
                    locked && styles.tabTextLocked,
                  ]}
                >
                  Period {period.periodNumber}
                </Text>
                {locked && (
                  <View
                    style={[
                      styles.tabStatusDot,
                      status.status === 'approved'
                        ? styles.dotApproved
                        : status.status === 'rejected'
                          ? styles.dotDeclined
                          : status.status === 'free'
                            ? styles.dotFree
                            : styles.dotPending,
                    ]}
                  />
                )}
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      </View>

      {/* ─── Selected Period Info ──────────────────────────────── */}
      {!selectedPeriod ? (
        <ScrollView
          contentContainerStyle={styles.emptyContainer}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
          }
        >
          <Ionicons name="hand-right-outline" size={64} color="#ccc" />
          <Text style={styles.emptyText}>
            Tap a period tab to mark attendance
          </Text>
          <Text style={styles.emptySubtext}>
            Classes unscheduled in the timetable will appear as 'Class'.
          </Text>
        </ScrollView>
      ) : (
        <View style={styles.periodInfo}>
          <View style={styles.periodInfoLeft}>
            <Text style={styles.periodSubject}>
              {getStatus(selectedPeriod)?.subjectName || selectedPeriod.subjectName || 'Unknown Subject'}
            </Text>
            <Text style={styles.periodCode}>
              Period {getStatus(selectedPeriod)?.period || selectedPeriod.periodNumber} •{' '}
              {getStatus(selectedPeriod)?.facultyName || selectedPeriod.facultyName || 'TBA'}
            </Text>
          </View>
          {isCurrentPeriodLocked && (
            <View
              style={[
                styles.lockedBadge,
                getStatus(selectedPeriod)?.status === 'approved'
                  ? styles.approvedBg
                  : getStatus(selectedPeriod)?.status === 'rejected'
                    ? styles.declinedBg
                    : getStatus(selectedPeriod)?.status === 'free'
                      ? styles.freeBg
                      : styles.pendingBg,
              ]}
            >
              <Ionicons
                name={getStatus(selectedPeriod)?.status === 'free' ? "cafe" : "lock-closed"}
                size={12}
                color="#fff"
              />
              <Text style={styles.lockedBadgeText}>
                {getStatus(selectedPeriod)?.status === 'free'
                  ? 'Free Hour'
                  : getStatus(selectedPeriod)?.status.charAt(0).toUpperCase() +
                  getStatus(selectedPeriod)?.status.slice(1)}
              </Text>
            </View>
          )}
        </View>
      )}

      {/* Rejection Reason & Edit Button for Rejected Records */}
      {selectedPeriod && getStatus(selectedPeriod)?.status === 'rejected' && (
        <View style={styles.rejectionNotice}>
          <View style={styles.rejectionNoticeHeader}>
            <Ionicons name="alert-circle" size={20} color="#e74c3c" />
            <Text style={styles.rejectionNoticeTitle}>Attendance Rejected</Text>
          </View>
          <Text style={styles.rejectionNoticeReason}>
            Reason: {getStatus(selectedPeriod)?.rejectionReason || 'No reason provided'}
          </Text>
          <View style={styles.editActiveBadge}>
            <Text style={styles.editActiveText}>Edit Mode Active</Text>
            <Ionicons name="create-outline" size={16} color="#fff" />
          </View>
        </View>
      )}

      {/* ─── Counters ─────────────────────────────────────────── */}
      {selectedPeriod && !isCurrentPeriodLocked && (
        <View style={styles.counters}>
          <CounterBox
            label="Total"
            count={totalCount}
            color="#2c3e50"
            bg="#d1ecf1"
          />
          <CounterBox
            label="Present"
            count={presentCount}
            color="#27ae60"
            bg="#d4edda"
          />
          <CounterBox
            label="Absent"
            count={absentCount}
            color="#e74c3c"
            bg="#f8d7da"
          />
        </View>
      )}

      {/* ─── Student List or Free Hour Info ─────────────────────────── */}
      {selectedPeriod && getStatus(selectedPeriod)?.status === 'free' ? (
        <View style={styles.freeHourInfoContainer}>
          <Ionicons name="cafe" size={80} color="#0f5f73" />
          <Text style={styles.freeHourTitle}>Free Hour</Text>
          <Text style={styles.freeHourSub}>
            This period was marked as a Free Hour.
          </Text>
          <View style={styles.freeHourDetails}>
            <Text style={styles.freeHourDetailText}>
              Date: {getStatus(selectedPeriod).date}
            </Text>
            <Text style={styles.freeHourDetailText}>
              Period: {getStatus(selectedPeriod).period}
            </Text>
            <Text style={styles.freeHourDetailText}>
              Marked By: {getStatus(selectedPeriod).submittedByName}
            </Text>
          </View>
        </View>
      ) : selectedPeriod && (
        <FlatList
          data={students}
          keyExtractor={(item) => item.uid}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
            />
          }
          contentContainerStyle={styles.studentListContent}
          ListHeaderComponent={
            loadingStudents ? (
              <ActivityIndicator
                size="small"
                color="#0f5f73"
                style={{ marginVertical: 20 }}
              />
            ) : null
          }
          ListEmptyComponent={
            !loadingStudents ? (
              <View style={styles.emptyStudents}>
                <Text style={styles.emptyStudentsText}>
                  No students found for this class.
                </Text>
              </View>
            ) : null
          }
          renderItem={({ item }) => {
            const att = studentAttendance[item.uid] || {};
            const isPresent = att.status === 'present';

            return (
              <TouchableOpacity
                style={[
                  styles.studentRow,
                  !isPresent && styles.absentRow,
                ]}
                onPress={() => {
                  if (!isCurrentPeriodLocked) toggleAttendance(item.uid);
                }}
                disabled={isCurrentPeriodLocked}
                activeOpacity={0.6}
              >
                <View style={styles.studentInfo}>
                  <Text style={styles.studentRoll}>
                    {item.rollNumber}
                  </Text>
                  <Text style={styles.studentName}>{item.name}</Text>
                </View>
                <View
                  style={[
                    styles.statusCircle,
                    isPresent
                      ? styles.presentCircle
                      : styles.absentCircle,
                  ]}
                >
                  <Text style={styles.statusLetter}>
                    {isPresent ? 'P' : 'A'}
                  </Text>
                </View>
              </TouchableOpacity>
            );
          }}
        />
      )}

      {/* ─── Submit Button ────────────────────────────────────── */}
      {selectedPeriod && !isCurrentPeriodLocked && (
        <View style={styles.submitBar}>
          <TouchableOpacity
            style={[
              styles.submitButton,
              submitting && styles.disabledBtn,
            ]}
            onPress={handleSubmitPress}
            disabled={submitting}
          >
            {submitting ? (
              <ActivityIndicator color="#fff" />
            ) : (
              <>
                <Ionicons
                  name="checkmark-done"
                  size={20}
                  color="#fff"
                />
                <Text style={styles.submitText}>
                  {editingDocId ? 'Update & Resubmit' : 'Submit Attendance'}
                </Text>
              </>
            )}
          </TouchableOpacity>

          {selectedPeriod.subjectCode === 'N/A' && !editingDocId && (
            <TouchableOpacity
              style={[
                styles.freeHourButton,
                submitting && styles.disabledBtn,
              ]}
              onPress={handleMarkFreeHour}
              disabled={submitting}
            >
              <Ionicons name="cafe-outline" size={20} color="#0f5f73" />
              <Text style={styles.freeHourText}>Mark as Free Hour</Text>
            </TouchableOpacity>
          )}
        </View>
      )}

      {/* ─── Faculty Selection Modal ──────────────────────────────── */}
      <Modal visible={showFacultyModal} transparent animationType="slide">
        <SafeAreaView style={styles.modalContainer}>
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle}>Select Faculty</Text>
            <TouchableOpacity
              onPress={() => {
                setShowFacultyModal(false);
              }}
            >
              <Ionicons name="close" size={24} color="#0f5f73" />
            </TouchableOpacity>
          </View>

          <FlatList
            data={facultyList}
            keyExtractor={(item) => `${item.id}_${item.subjectName}`}
            renderItem={({ item }) => (
              <TouchableOpacity
                style={[
                  styles.facultyItem,
                  selectedFaculty?.id === item.id &&
                  styles.selectedFacultyItem,
                ]}
                onPress={() => selectFaculty(item)}
                disabled={submitting}
              >
                <View style={styles.facultyInfo}>
                  <Text style={styles.facultyItemName}>{item.name}</Text>
                  <Text style={styles.facultyItemEmail}>{item.subjectName}</Text>
                </View>
                {selectedFaculty?.id === item.id && (
                  <Ionicons
                    name="checkmark-circle"
                    size={22}
                    color="#27ae60"
                  />
                )}
              </TouchableOpacity>
            )}
            contentContainerStyle={styles.facultyListContent}
          />


          {/* Final Submit button in Modal */}
          <View style={styles.modalSubmitBar}>
            <TouchableOpacity
              style={[
                styles.confirmButton,
                (!selectedFaculty || submitting) && styles.disabledBtn,
              ]}
              onPress={confirmSubmit}
              disabled={!selectedFaculty || submitting}
            >
              {submitting ? (
                <ActivityIndicator color="#fff" />
              ) : (
                <Text style={styles.confirmText}>
                  {selectedFaculty
                    ? `Submit Attendance — ${selectedFaculty.name}`
                    : 'Select a faculty first'}
                </Text>
              )}
            </TouchableOpacity>
          </View>
        </SafeAreaView>
      </Modal>

      {/* ─── Attendance History Modal ─────────────────────────────────── */}
      <Modal visible={historyModalVisible} animationType="slide">
        <SafeAreaView style={styles.modalContainer}>
          <View style={styles.modalHeader}>
            <View>
              <Text style={styles.modalTitle}>Attendance History</Text>
              <Text style={styles.modalSub}>{repInfo.departmentCode} — {repInfo.joiningYear}</Text>
            </View>
            <View style={styles.headerRightActions}>
              {historyRecords.length > 0 && (
                <TouchableOpacity
                  style={styles.deleteAllBtn}
                  onPress={handleDeleteAllHistory}
                >
                  <Ionicons name="trash-outline" size={20} color="#e74c3c" />
                  <Text style={styles.deleteAllText}>Clear All</Text>
                </TouchableOpacity>
              )}
              <TouchableOpacity onPress={() => setHistoryModalVisible(false)} style={styles.closeModalBtn}>
                <Ionicons name="close" size={28} color="#0f5f73" />
              </TouchableOpacity>
            </View>
          </View>

          {loadingHistory ? (
            <View style={styles.center}>
              <ActivityIndicator size="large" color="#0f5f73" />
            </View>
          ) : (
            <FlatList
              data={historyRecords}
              keyExtractor={(item) => item.id}
              contentContainerStyle={styles.historyListContent}
              renderItem={({ item }) => {
                return (
                  <View style={styles.historyCard}>
                    <View style={styles.historyCardHeader}>
                      <View style={styles.historyDateGroup}>
                        <Text style={styles.historyDate}>{item.date}</Text>
                        <View style={[
                          styles.statusSmallBadge,
                          item.status === 'approved' ? styles.bgSuccess :
                            item.status === 'rejected' ? styles.bgDanger : styles.bgWarning
                        ]}>
                          <Text style={styles.statusSmallText}>{item.status?.toUpperCase()}</Text>
                        </View>
                      </View>
                      <TouchableOpacity
                        onPress={() => handleDeleteHistoryItem(item.id, item.status)}
                        style={styles.historyTrashBtn}
                      >
                        <Ionicons name="trash-bin-outline" size={18} color="#e74c3c" />
                      </TouchableOpacity>
                    </View>

                    <View style={styles.historyCardBody}>
                      <Text style={styles.historySubject}>{item.subjectName}</Text>
                      <Text style={styles.historyMeta}>Period {item.period} • {item.facultyName}</Text>

                      <View style={styles.absenteesSection}>
                        <Text style={styles.absenteesLabel}>Absentees:</Text>
                        <Text style={styles.absenteesValue}>
                          {getAbsentRollNumbers(item.studentAttendance)}
                        </Text>
                      </View>
                    </View>
                  </View>
                );
              }}
              ListEmptyComponent={
                <View style={styles.emptyContainer}>
                  <Ionicons name="time-outline" size={64} color="#ccc" />
                  <Text style={styles.emptyText}>No attendance records found</Text>
                </View>
              }
            />
          )}
        </SafeAreaView>
      </Modal>
    </SafeAreaView>
  );
};

// ── small helpers ──────────────────────────────────────────────────────────
const CounterBox = ({ label, count, color, bg }) => (
  <View style={[styles.counterCard, { backgroundColor: bg }]}>
    <Text style={[styles.counterNumber, { color }]}>{count}</Text>
    <Text style={styles.counterLabel}>{label}</Text>
  </View>
);

// ── styles ─────────────────────────────────────────────────────────────────
const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f9f9f9' },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },

  // Header
  header: {
    backgroundColor: '#0f5f73',
    paddingHorizontal: 20,
    paddingVertical: 16,
    flexDirection: 'row',
    alignItems: 'center',
  },
  backBtn: { marginRight: 15 },
  headerContent: { flex: 1 },
  headerTitle: { fontSize: 20, fontWeight: '700', color: '#fff' },
  headerSub: { fontSize: 13, color: 'rgba(255,255,255,0.8)', marginTop: 2 },
  historyBtn: { padding: 5 },

  // Rejection Notice
  rejectionNotice: {
    backgroundColor: '#fff5f5',
    margin: 16,
    padding: 16,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#fbd5d5',
  },
  rejectionNoticeHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 8,
  },
  rejectionNoticeTitle: {
    fontSize: 15,
    fontWeight: 'bold',
    color: '#c81e1e',
  },
  rejectionNoticeReason: {
    fontSize: 14,
    color: '#9b1c1c',
    fontStyle: 'italic',
    marginBottom: 12,
  },
  editActiveBadge: {
    backgroundColor: '#27ae60',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
    borderRadius: 8,
    marginTop: 4,
    gap: 6,
  },
  editActiveText: {
    color: '#fff',
    fontWeight: '700',
    fontSize: 13,
  },

  // Attendance History
  historyListContent: { padding: 16 },
  historyCard: {
    backgroundColor: '#fff',
    borderRadius: 12,
    padding: 16,
    marginBottom: 16,
    elevation: 2,
    shadowColor: '#000',
    shadowOpacity: 0.1,
    shadowRadius: 4,
  },
  historyCardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
    paddingBottom: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#f3f4f6',
  },
  historyDate: {
    fontSize: 14,
    fontWeight: 'bold',
    color: '#374151',
  },
  statusSmallBadge: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  statusSmallText: {
    fontSize: 10,
    fontWeight: 'bold',
    color: '#374151',
  },
  bgSuccess: { backgroundColor: '#def7ec' },
  bgDanger: { backgroundColor: '#fde8e8' },
  bgWarning: { backgroundColor: '#fef3c7' },
  headerRightActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  deleteAllBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#fff1f0',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#ffa39e',
  },
  deleteAllText: {
    color: '#e74c3c',
    fontSize: 12,
    fontWeight: '700',
  },
  closeModalBtn: {
    padding: 4,
  },
  historyDateGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  historyTrashBtn: {
    padding: 8,
    borderRadius: 8,
    backgroundColor: '#fff1f0',
  },
  historyCardBody: { gap: 4 },
  historySubject: {
    fontSize: 16,
    fontWeight: 'bold',
    color: '#111827',
  },
  historyMeta: {
    fontSize: 13,
    color: '#6b7280',
  },
  absenteesSection: {
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#f3f4f6',
  },
  absenteesLabel: {
    fontSize: 11,
    fontWeight: 'bold',
    color: '#9ca3af',
    textTransform: 'uppercase',
  },
  absenteesValue: {
    fontSize: 13,
    color: '#dc2626',
    fontWeight: '500',
    marginTop: 2,
  },
  modalSub: {
    fontSize: 12,
    color: '#7f8c8d',
    marginTop: 2,
  },

  // Info bar (like yearIndicatorContainer)
  infoBar: {
    backgroundColor: '#fff',
    paddingVertical: 12,
    paddingHorizontal: 20,
    borderBottomWidth: 1,
    borderBottomColor: '#eee',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  infoBadge: {
    backgroundColor: '#0f5f73',
    paddingHorizontal: 14,
    paddingVertical: 5,
    borderRadius: 20,
  },
  infoBadgeText: { color: '#fff', fontWeight: '700', fontSize: 13 },
  infoName: { fontSize: 13, color: '#7f8c8d', fontWeight: '500' },

  // Period tabs
  tabContainer: {
    backgroundColor: '#fff',
    borderBottomWidth: 1,
    borderBottomColor: '#eee',
  },
  tabScroll: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 8,
  },
  tab: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: '#f0f0f0',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  tabSelected: {
    backgroundColor: '#0f5f73',
  },
  tabLocked: {
    backgroundColor: '#e8e8e8',
    opacity: 0.7,
  },
  tabText: { fontSize: 13, fontWeight: '700', color: '#555' },
  tabTextSelected: { color: '#fff' },
  tabTextLocked: { color: '#999' },
  tabStatusDot: { width: 8, height: 8, borderRadius: 4 },
  dotPending: { backgroundColor: '#f39c12' },
  dotApproved: { backgroundColor: '#27ae60' },
  dotDeclined: { backgroundColor: '#e74c3c' },
  dotFree: { backgroundColor: '#95a5a6' },

  // Period info
  periodInfo: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: '#fff',
    borderBottomWidth: 1,
    borderBottomColor: '#f0f0f0',
  },
  periodInfoLeft: { flex: 1 },
  periodSubject: { fontSize: 16, fontWeight: '700', color: '#2c3e50' },
  periodCode: { fontSize: 12, color: '#7f8c8d', marginTop: 2 },
  lockedBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    gap: 4,
  },
  pendingBg: { backgroundColor: '#f39c12' },
  approvedBg: { backgroundColor: '#27ae60' },
  declinedBg: { backgroundColor: '#e74c3c' },
  freeBg: { backgroundColor: '#95a5a6' },
  lockedBadgeText: { color: '#fff', fontSize: 11, fontWeight: '700' },

  // Counters
  counters: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: '#fff',
    borderBottomWidth: 1,
    borderBottomColor: '#f0f0f0',
  },
  counterCard: {
    flex: 1,
    marginHorizontal: 4,
    paddingVertical: 10,
    borderRadius: 10,
    alignItems: 'center',
  },
  counterNumber: { fontSize: 20, fontWeight: '800' },
  counterLabel: { fontSize: 10, color: '#555', marginTop: 2, textTransform: 'uppercase' },

  // Student list
  studentListContent: { paddingBottom: 100 },
  studentRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#f0f0f0',
    backgroundColor: '#fff',
  },
  absentRow: { backgroundColor: '#fff5f5' },
  studentInfo: { flex: 1 },
  studentRoll: { fontSize: 11, color: '#95a5a6', fontWeight: '600' },
  studentName: { fontSize: 14, fontWeight: '500', color: '#2c3e50', marginTop: 2 },
  statusCircle: {
    width: 40,
    height: 40,
    borderRadius: 20,
    justifyContent: 'center',
    alignItems: 'center',
    marginLeft: 12,
  },
  presentCircle: { backgroundColor: '#27ae60' },
  absentCircle: { backgroundColor: '#e74c3c' },
  statusLetter: { color: '#fff', fontWeight: '700', fontSize: 16 },

  // Submit bar
  submitBar: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    paddingHorizontal: 12,
    paddingVertical: 12,
    paddingBottom: 24,
    backgroundColor: '#fff',
    borderTopWidth: 1,
    borderTopColor: '#e0e0e0',
  },
  submitButton: {
    backgroundColor: '#0f5f73',
    paddingVertical: 14,
    borderRadius: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  disabledBtn: { opacity: 0.5 },
  submitText: { color: '#fff', fontWeight: '700', fontSize: 16 },
  freeHourButton: {
    backgroundColor: '#e6f0f4',
    paddingVertical: 12,
    borderRadius: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginTop: 10,
    borderWidth: 1,
    borderColor: '#0f5f73',
  },
  freeHourText: { color: '#0f5f73', fontWeight: '700', fontSize: 15 },

  // Free Hour Display
  freeHourInfoContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 40,
    backgroundColor: '#fff',
  },
  freeHourTitle: {
    fontSize: 24,
    fontWeight: 'bold',
    color: '#0f5f73',
    marginTop: 16,
  },
  freeHourSub: {
    fontSize: 16,
    color: '#7f8c8d',
    textAlign: 'center',
    marginTop: 8,
  },
  freeHourDetails: {
    marginTop: 24,
    padding: 16,
    backgroundColor: '#f8f9fa',
    borderRadius: 12,
    width: '100%',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#eee',
  },
  freeHourDetailText: {
    fontSize: 14,
    color: '#2c3e50',
    marginVertical: 2,
    fontWeight: '500',
  },

  // Empty states
  emptyContainer: { flex: 1, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 32 },
  emptyText: { fontSize: 16, fontWeight: '600', color: '#666', marginTop: 16, textAlign: 'center' },
  emptySubtext: { fontSize: 13, color: '#999', marginTop: 8, textAlign: 'center' },
  emptyStudents: { paddingVertical: 40, alignItems: 'center' },
  emptyStudentsText: { fontSize: 14, color: '#999' },

  // Loading / error
  loadingText: { marginTop: 12, fontSize: 14, color: '#666' },
  errorText: { fontSize: 14, color: '#d32f2f', marginBottom: 16 },
  retryBtn: {
    paddingHorizontal: 20,
    paddingVertical: 10,
    backgroundColor: '#0f5f73',
    borderRadius: 8,
  },
  retryText: { color: '#fff', fontWeight: '600' },

  // Modal
  modalContainer: { flex: 1, backgroundColor: '#f5f5f5' },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 14,
    backgroundColor: '#fff',
    borderBottomWidth: 1,
    borderBottomColor: '#e0e0e0',
  },
  modalTitle: { fontSize: 18, fontWeight: '700', color: '#0f5f73' },
  facultyListContent: { paddingHorizontal: 12, paddingBottom: 12, paddingTop: 12 },
  facultyItem: {
    backgroundColor: '#fff',
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginVertical: 4,
    borderRadius: 10,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#e0e0e0',
  },
  selectedFacultyItem: { backgroundColor: '#f0f8ff', borderColor: '#0f5f73' },
  facultyInfo: { flex: 1 },
  facultyItemName: { fontSize: 14, fontWeight: '600', color: '#333' },
  facultyItemEmail: { fontSize: 12, color: '#888', marginTop: 2 },
  emptyList: { paddingVertical: 40, alignItems: 'center' },
  emptyListText: { fontSize: 14, color: '#999' },
  modalSubmitBar: {
    paddingHorizontal: 12,
    paddingVertical: 12,
    backgroundColor: '#fff',
    borderTopWidth: 1,
    borderTopColor: '#e0e0e0',
  },
  confirmButton: {
    backgroundColor: '#27ae60',
    paddingVertical: 14,
    borderRadius: 10,
    alignItems: 'center',
  },
  confirmText: { color: '#fff', fontWeight: '700', fontSize: 15 },
});

export default RepAttendanceDashboard;
