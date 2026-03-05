import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import {
  doc,
  getDoc,
  onSnapshot,
  query,
  setDoc,
  updateDoc,
  where,
  collection,
  orderBy,
  serverTimestamp,
  deleteDoc,
  writeBatch,
} from 'firebase/firestore';
import { useEffect, useState } from 'react';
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
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { auth, db } from '../firebase/firebaseConfig';

// ---------------------------------------------------------------------------
// Faculty Attendance Management Screen
// – Shows all pending attendance submissions addressed to this faculty
// – Faculty can open a detail view with full student list & stats
// – Approve or Decline; once acted upon the record is permanently locked
// ---------------------------------------------------------------------------

const AttendanceManagementScreen = () => {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [facultyData, setFacultyData] = useState(null);
  const [activeTab, setActiveTab] = useState('pending'); // 'pending', 'approved', 'rejected'
  const [attendanceRecords, setAttendanceRecords] = useState([]);
  const [selectedAttendance, setSelectedAttendance] = useState(null);
  const [showDetail, setShowDetail] = useState(false);
  const [showRejectModal, setShowRejectModal] = useState(false);
  const [rejectionReason, setRejectionReason] = useState('');
  const [actionInProgress, setActionInProgress] = useState(false);

  // ── init ─────────────────────────────────────────────────────────────────
  useEffect(() => {
    let unsub = null;
    const init = async () => {
      unsub = await loadFacultyData();
    };
    init();
    return () => {
      if (unsub) unsub();
    };
  }, [activeTab]);

  // ── load faculty info ────────────────────────────────────────────────────
  const loadFacultyData = async () => {
    try {
      setLoading(true);
      const user = auth.currentUser;

      if (!user) {
        Alert.alert('Error', 'Please login first');
        router.back();
        return null;
      }

      const userDoc = await getDoc(doc(db, 'users', user.uid));
      let fData = {
        uid: user.uid,
        name: user.email,
        email: user.email,
      };

      if (userDoc.exists()) {
        const d = userDoc.data();
        fData = {
          uid: user.uid,
          name: d.name || user.email,
          email: user.email,
        };
      } else {
        // Create minimal user doc if missing
        await setDoc(doc(db, 'users', user.uid), {
          uid: user.uid,
          email: user.email,
          name: user.email,
          role: 'faculty',
        });
      }

      setFacultyData(fData);

      // Start real-time listener for current tab
      const unsub = listenForAttendance(fData, activeTab);
      return unsub;
    } catch (err) {
      console.error('Error loading faculty data:', err);
      Alert.alert('Error', 'Failed to load attendance management');
    } finally {
      setLoading(false);
    }
    return null;
  };

  // ── real-time listener ───────────────────────────────────────────
  const listenForAttendance = (fData, status) => {
    try {
      const attendanceRef = collection(db, 'attendance');
      const q = query(
        attendanceRef,
        where('status', '==', status),
        where('facultyId', '==', fData.uid),
        orderBy('submittedAt', 'desc')
      );

      return onSnapshot(q, (snapshot) => {
        const docs = snapshot.docs.map((d) => ({
          id: d.id,
          ...d.data(),
        }));
        setAttendanceRecords(docs);
      });
    } catch (err) {
      console.error('Error setting up attendance listener:', err);
      return null;
    }
  };

  // ── approve / reject ────────────────────────────────────────────────────
  const handleAction = async (attendance, action, reason = '') => {
    if (!attendance) return;

    try {
      setActionInProgress(true);

      const attendanceDocRef = doc(db, 'attendance', attendance.id);

      const updatePayload = {
        status: action === 'approve' ? 'approved' : 'rejected',
        reviewedAt: serverTimestamp(),
        reviewedBy: facultyData.name,
      };

      if (action === 'reject') {
        updatePayload.rejectionReason = reason;
      } else {
        updatePayload.rejectionReason = ''; // Clear reason on approval
      }

      await updateDoc(attendanceDocRef, updatePayload);

      Alert.alert(
        'Success',
        `Attendance ${action === 'approve' ? 'approved' : 'rejected'} successfully`,
      );

      setShowDetail(false);
      setSelectedAttendance(null);
    } catch (err) {
      console.error('Error updating attendance:', err);
      Alert.alert('Error', 'Failed to update attendance');
    } finally {
      setActionInProgress(false);
    }
  };

  const handleDeleteRecord = (id, status) => {
    Alert.alert(
      'Confirm Delete',
      `Are you sure you want to delete this ${status} attendance record? This will permanently remove it from both yours and the Class Rep's records.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            try {
              await deleteDoc(doc(db, 'attendance', id));
              // Note: onSnapshot listener will handle UI update
            } catch (err) {
              console.error('Error deleting record:', err);
              Alert.alert('Error', 'Failed to delete record');
            }
          },
        },
      ]
    );
  };

  const handleClearTab = () => {
    if (attendanceRecords.length === 0) {
      Alert.alert('Info', `There are no records in the ${activeTab} list to clear.`);
      return;
    }

    Alert.alert(
      'Clear All',
      `Are you sure you want to delete ALL ${attendanceRecords.length} records in the ${activeTab.toUpperCase()} tab? This action cannot be undone.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: `Delete All ${activeTab.toUpperCase()}`,
          style: 'destructive',
          onPress: async () => {
            try {
              const batch = writeBatch(db);
              attendanceRecords.forEach((record) => {
                batch.delete(doc(db, 'attendance', record.id));
              });
              await batch.commit();
              Alert.alert('Success', `Cleared all ${activeTab} records.`);
            } catch (err) {
              console.error('Error clearing tab:', err);
              Alert.alert('Error', 'Failed to clear records');
            }
          },
        },
      ]
    );
  };

  // ── render a card in the list ────────────────────────────────────────────
  const renderCard = ({ item }) => {
    return (
      <TouchableOpacity
        style={styles.card}
        onPress={() => {
          setSelectedAttendance(item);
          setShowDetail(true);
        }}
        activeOpacity={0.7}
      >
        <View style={styles.cardTop}>
          <View style={styles.cardTitleArea}>
            <Text style={styles.cardSubject}>{item.subjectName || 'Unknown'}</Text>
            <Text style={styles.cardCode}>{item.subjectCode || 'N/A'}</Text>
            <Text style={styles.cardMeta}>
              {item.department} — {item.academicYear}
            </Text>
            <Text style={styles.cardMeta}>
              {item.date} — Period {item.period}
            </Text>
          </View>
          <View style={styles.cardRightActions}>
            <View style={[
              styles.statusBadge,
              item.status === 'approved' ? styles.approvedBadge :
                item.status === 'rejected' ? styles.rejectedBadge : styles.pendingBadge
            ]}>
              <Text style={styles.statusText}>{item.status?.toUpperCase()}</Text>
            </View>
            <TouchableOpacity
              onPress={() => handleDeleteRecord(item.id, item.status)}
              style={styles.cardDeleteBtn}
            >
              <Ionicons name="trash-outline" size={20} color="#e74c3c" />
            </TouchableOpacity>
          </View>
        </View>

        <View style={styles.cardStats}>
          <StatMini label="Present" value={item.presentCount || 0} color="#27ae60" />
          <StatMini label="Absent" value={item.absentCount || 0} color="#e74c3c" />
          <StatMini label="%" value={`${item.attendancePercentage || 0}%`} color="#2c3e50" />
        </View>

      </TouchableOpacity>
    );
  };

  // ── loading ──────────────────────────────────────────────────────────────
  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color="#0f5f73" />
        <Text style={styles.loadingText}>Loading pending attendance…</Text>
      </View>
    );
  }

  if (!facultyData) {
    return (
      <View style={styles.center}>
        <Text style={styles.errorText}>Failed to load faculty information</Text>
      </View>
    );
  }

  // ── main render ──────────────────────────────────────────────────────────
  return (
    <SafeAreaView style={styles.container}>
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backBtn}>
          <Ionicons name="arrow-back" size={24} color="#fff" />
        </TouchableOpacity>
        <View style={styles.headerContent}>
          <Text style={styles.headerTitle}>Attendance Approval</Text>
          <Text style={styles.headerSub}>{facultyData.name}</Text>
        </View>
      </View>

      {/* Tabs */}
      <View style={styles.tabsContainer}>
        <TabButton
          label="Pending"
          active={activeTab === 'pending'}
          onPress={() => setActiveTab('pending')}
          count={activeTab === 'pending' ? attendanceRecords.length : 0}
        />
        <TabButton
          label="Approved"
          active={activeTab === 'approved'}
          onPress={() => setActiveTab('approved')}
          activeColor="#27ae60"
        />
        <TabButton
          label="Rejected"
          active={activeTab === 'rejected'}
          onPress={() => setActiveTab('rejected')}
          activeColor="#e74c3c"
        />
      </View>

      {attendanceRecords.length > 0 && (
        <View style={styles.clearTabContainer}>
          <Text style={styles.clearTabCount}>
            {attendanceRecords.length} records found
          </Text>
          <TouchableOpacity
            style={styles.clearTabBtn}
            onPress={handleClearTab}
          >
            <Ionicons name="trash-outline" size={16} color="#e74c3c" />
            <Text style={styles.clearTabText}>Clear All {activeTab.toUpperCase()}</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* List */}
      <FlatList
        data={attendanceRecords}
        renderItem={renderCard}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.listContent}
        ListEmptyComponent={
          <View style={styles.emptyContainer}>
            <Ionicons name="documents-outline" size={60} color="#bdc3c7" />
            <Text style={styles.emptyText}>No {activeTab} attendance found</Text>
          </View>
        }
      />

      {/* Detail Modal */}
      <Modal visible={showDetail} animationType="slide">
        <SafeAreaView style={styles.modalContainer}>
          {/* Modal header */}
          <View style={styles.modalHeader}>
            <TouchableOpacity onPress={() => setShowDetail(false)}>
              <Ionicons name="close" size={28} color="#fff" />
            </TouchableOpacity>
            <Text style={styles.modalHeaderTitle}>
              {selectedAttendance?.status?.toUpperCase() || ''} Attendance
            </Text>
            <View style={{ width: 28 }} />
          </View>

          {selectedAttendance ? (
            <>
              <ScrollView style={styles.modalBody} showsVerticalScrollIndicator={false}>
                {/* Status Badge in Detail */}
                <View style={[
                  styles.detailStatusBadge,
                  selectedAttendance.status === 'approved' ? styles.bgSuccess :
                    selectedAttendance.status === 'rejected' ? styles.bgDanger : styles.bgWarning
                ]}>
                  <Text style={styles.detailStatusText}>{selectedAttendance.status.toUpperCase()}</Text>
                </View>

                {/* Info blocks */}
                <View style={styles.infoRow}>
                  <InfoBlock label="Subject" value={selectedAttendance.subjectName} />
                  <InfoBlock label="Code" value={selectedAttendance.subjectCode || 'N/A'} />
                </View>
                <View style={styles.infoRow}>
                  <InfoBlock label="Date" value={selectedAttendance.date} />
                  <InfoBlock
                    label="Period"
                    value={`${selectedAttendance.period}`}
                  />
                </View>
                <View style={styles.infoRow}>
                  <InfoBlock label="Class" value={`${selectedAttendance.department} — ${selectedAttendance.academicYear}`} />
                </View>

                {/* Stats */}
                <View style={styles.statsRow}>
                  <StatBlock
                    label="Present"
                    value={selectedAttendance.presentCount || 0}
                    color="#27ae60"
                  />
                  <StatBlock
                    label="Absent"
                    value={selectedAttendance.absentCount || 0}
                    color="#e74c3c"
                  />
                  <StatBlock
                    label="Attendance"
                    value={`${selectedAttendance.attendancePercentage || '0'}%`}
                    color="#2c3e50"
                  />
                </View>

                {/* Student list */}
                <View style={styles.studentSection}>
                  <Text style={styles.studentSectionTitle}>Attendance Details</Text>
                  {Array.isArray(selectedAttendance.studentAttendance) ? (
                    [...selectedAttendance.studentAttendance]
                      .sort((a, b) => {
                        const numA = parseInt(a.rollNumber, 10);
                        const numB = parseInt(b.rollNumber, 10);
                        if (!isNaN(numA) && !isNaN(numB)) {
                          return numA - numB;
                        }
                        return (a.rollNumber || '').localeCompare(b.rollNumber || '');
                      })
                      .map((student, index) => (
                        <View key={student.studentId || index} style={styles.studentRow}>
                          <View style={styles.studentInfo}>
                            <Text style={student.status === 'absent' ? [styles.studentName, { color: '#e74c3c' }] : styles.studentName}>{student.studentName}</Text>
                            <Text style={styles.studentRoll}>{student.rollNumber}</Text>
                          </View>
                          <View
                            style={[
                              styles.studentStatus,
                              student.status === 'present'
                                ? styles.statusPresent
                                : styles.statusAbsent,
                            ]}
                          >
                            <Text style={styles.statusLetter}>
                              {student.status === 'present' ? 'P' : 'A'}
                            </Text>
                          </View>
                        </View>
                      ))
                  ) : (
                    <Text style={styles.emptyText}>No student data available</Text>
                  )}
                </View>

                <View style={{ height: 100 }} />
              </ScrollView>

              {/* Action buttons - Only show for pending attendance */}
              {selectedAttendance.status === 'pending' && (
                <View style={styles.actionBar}>
                  <TouchableOpacity
                    style={[styles.actionBtn, styles.declineBtn]}
                    onPress={() => setShowRejectModal(true)}
                    disabled={actionInProgress}
                  >
                    <Ionicons name="close-circle" size={20} color="#fff" />
                    <Text style={styles.actionText}>Reject</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[styles.actionBtn, styles.approveBtn]}
                    onPress={() => handleAction(selectedAttendance, 'approve')}
                    disabled={actionInProgress}
                  >
                    {actionInProgress ? (
                      <ActivityIndicator size="small" color="#fff" />
                    ) : (
                      <>
                        <Ionicons name="checkmark-circle" size={20} color="#fff" />
                        <Text style={styles.actionText}>Approve</Text>
                      </>
                    )}
                  </TouchableOpacity>
                </View>
              )}
            </>
          ) : (
            <View style={styles.center}>
              <ActivityIndicator size="small" color="#0f5f73" />
            </View>
          )}
        </SafeAreaView>
      </Modal>
      {/* Rejection Modal */}
      <Modal visible={showRejectModal} transparent animationType="fade">
        <View style={styles.rejectionOverlay}>
          <View style={styles.rejectionContent}>
            <Text style={styles.rejectionTitle}>Rejection Reason</Text>
            <Text style={styles.rejectionSub}>Please enter why you are rejecting this attendance.</Text>

            <TextInput
              style={styles.rejectionInput}
              placeholder="Enter reason..."
              multiline
              numberOfLines={4}
              value={rejectionReason}
              onChangeText={setRejectionReason}
            />

            <View style={styles.rejectionActions}>
              <TouchableOpacity
                style={styles.cancelActionBtn}
                onPress={() => {
                  setShowRejectModal(false);
                  setRejectionReason('');
                }}
              >
                <Text style={styles.cancelActionText}>Cancel</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.confirmRejectBtn, !rejectionReason.trim() && styles.disabledBtn]}
                onPress={() => {
                  handleAction(selectedAttendance, 'reject', rejectionReason);
                  setShowRejectModal(false);
                  setRejectionReason('');
                }}
                disabled={!rejectionReason.trim() || actionInProgress}
              >
                <Text style={styles.confirmRejectText}>Confirm Reject</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
};

// ── tiny helper components ─────────────────────────────────────────────────
const TabButton = ({ label, active, onPress, count, activeColor = '#0f5f73' }) => (
  <TouchableOpacity
    style={[
      styles.tabButton,
      active && { borderBottomColor: activeColor }
    ]}
    onPress={onPress}
  >
    <Text style={[styles.tabLabel, active && { color: activeColor }]}>{label}</Text>
    {count > 0 && (
      <View style={styles.tabBadge}>
        <Text style={styles.tabBadgeText}>{count}</Text>
      </View>
    )}
  </TouchableOpacity>
);

const StatMini = ({ label, value, color }) => (
  <View style={styles.statMini}>
    <Text style={styles.statMiniLabel}>{label}</Text>
    <Text style={[styles.statMiniValue, { color }]}>{value}</Text>
  </View>
);

const InfoBlock = ({ label, value }) => (
  <View style={styles.infoBlock}>
    <Text style={styles.infoLabel}>{label}</Text>
    <Text style={styles.infoValue}>{value}</Text>
  </View>
);

const StatBlock = ({ label, value, color }) => (
  <View style={styles.statBlock}>
    <Text style={styles.statBlockLabel}>{label}</Text>
    <Text style={[styles.statBlockValue, { color }]}>{value}</Text>
  </View>
);

// ── styles ─────────────────────────────────────────────────────────────────
const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f8f9fa' },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  loadingText: { marginTop: 10, color: '#7f8c8d', fontSize: 14 },
  errorText: { color: '#e74c3c', fontSize: 16 },

  // Tabs
  tabsContainer: {
    flexDirection: 'row',
    backgroundColor: '#fff',
    borderBottomWidth: 1,
    borderBottomColor: '#ecf0f1',
  },
  tabButton: {
    flex: 1,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
    borderBottomWidth: 3,
    borderBottomColor: 'transparent',
    flexDirection: 'row',
    gap: 6
  },
  tabLabel: {
    fontSize: 14,
    fontWeight: '600',
    color: '#95a5a6'
  },
  tabBadge: {
    backgroundColor: '#e74c3c',
    borderRadius: 10,
    width: 20,
    height: 20,
    justifyContent: 'center',
    alignItems: 'center'
  },
  tabBadgeText: {
    color: '#fff',
    fontSize: 10,
    fontWeight: 'bold'
  },

  // Header
  header: {
    backgroundColor: '#0f5f73',
    padding: 16,
    flexDirection: 'row',
    alignItems: 'center',
  },
  backBtn: { marginRight: 12 },
  headerContent: { flex: 1 },
  headerTitle: { fontSize: 20, fontWeight: 'bold', color: '#fff' },
  headerSub: { fontSize: 12, color: '#e6f0f4', marginTop: 4 },

  // List
  listContent: { padding: 12 },

  // Card
  card: {
    backgroundColor: '#fff',
    borderRadius: 12,
    padding: 16,
    marginBottom: 12,
    elevation: 2,
    shadowColor: '#000',
    shadowOpacity: 0.05,
    shadowRadius: 5,
  },
  cardTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 12,
  },
  cardTitleArea: { flex: 1 },
  cardSubject: { fontSize: 16, fontWeight: 'bold', color: '#2c3e50' },
  cardCode: { fontSize: 12, color: '#7f8c8d', marginTop: 2 },
  cardMeta: { fontSize: 11, color: '#95a5a6', marginTop: 4 },
  cardRightActions: {
    alignItems: 'flex-end',
    gap: 8,
  },
  statusBadge: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    minWidth: 70,
    alignItems: 'center',
  },
  pendingBadge: {
    backgroundColor: '#f39c12',
  },
  approvedBadge: {
    backgroundColor: '#27ae60',
  },
  rejectedBadge: {
    backgroundColor: '#e74c3c',
  },
  statusText: { color: '#fff', fontSize: 10, fontWeight: 'bold' },
  cardDeleteBtn: {
    padding: 6,
    backgroundColor: '#fff1f0',
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#ffa39e',
  },
  cardStats: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: '#ecf0f1',
    paddingVertical: 10,
    marginBottom: 10,
  },
  statMini: { alignItems: 'center' },
  statMiniLabel: { fontSize: 10, color: '#7f8c8d', fontWeight: '600', textTransform: 'uppercase' },
  statMiniValue: { fontSize: 16, fontWeight: 'bold', marginTop: 2 },
  cardSubmitter: { fontSize: 11, color: '#95a5a6', fontStyle: 'italic' },

  // Clear Tab
  clearTabContainer: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 10,
    backgroundColor: '#fff',
    borderBottomWidth: 1,
    borderBottomColor: '#ecf0f1',
  },
  clearTabCount: {
    fontSize: 12,
    color: '#7f8c8d',
    fontWeight: '600',
  },
  clearTabBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#fff1f0',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#ffa39e',
  },
  clearTabText: {
    color: '#e74c3c',
    fontSize: 11,
    fontWeight: 'bold',
  },

  // Empty
  emptyContainer: { alignItems: 'center', marginTop: 100 },
  emptyText: { marginTop: 15, color: '#95a5a6', textAlign: 'center', paddingHorizontal: 40 },

  // Modal
  modalContainer: { flex: 1, backgroundColor: '#f8f9fa' },
  modalHeader: {
    backgroundColor: '#0f5f73',
    padding: 16,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  modalHeaderTitle: { fontSize: 18, fontWeight: 'bold', color: '#fff' },
  modalBody: { flex: 1, paddingHorizontal: 12, paddingTop: 12 },

  // Info row
  infoRow: { flexDirection: 'row', gap: 12, marginBottom: 12 },
  infoBlock: {
    flex: 1,
    backgroundColor: '#fff',
    padding: 12,
    borderRadius: 10,
    elevation: 1,
    shadowColor: '#000',
    shadowOpacity: 0.03,
    shadowRadius: 2,
  },
  infoLabel: {
    fontSize: 11,
    color: '#7f8c8d',
    textTransform: 'uppercase',
    fontWeight: '600',
    marginBottom: 6,
  },
  infoValue: { fontSize: 14, fontWeight: '600', color: '#2c3e50' },

  // Stats row
  statsRow: { flexDirection: 'row', gap: 8, marginBottom: 16 },
  statBlock: {
    flex: 1,
    backgroundColor: '#fff',
    padding: 12,
    borderRadius: 10,
    alignItems: 'center',
    elevation: 1,
    shadowColor: '#000',
    shadowOpacity: 0.03,
    shadowRadius: 2,
  },
  statBlockLabel: {
    fontSize: 10,
    color: '#7f8c8d',
    textTransform: 'uppercase',
    fontWeight: '600',
  },
  statBlockValue: { fontSize: 22, fontWeight: 'bold', marginTop: 6 },

  // Detail Status
  detailStatusBadge: {
    paddingVertical: 8,
    borderRadius: 8,
    alignItems: 'center',
    marginBottom: 16
  },
  bgSuccess: { backgroundColor: '#d4edda' },
  bgDanger: { backgroundColor: '#f8d7da' },
  bgWarning: { backgroundColor: '#fff3cd' },
  detailStatusText: { fontSize: 13, fontWeight: 'bold', color: '#2c3e50' },

  // Student section
  studentSection: {
    backgroundColor: '#fff',
    padding: 12,
    borderRadius: 10,
    marginBottom: 16,
    elevation: 1,
    shadowColor: '#000',
    shadowOpacity: 0.03,
    shadowRadius: 2,
  },
  studentSectionTitle: { fontSize: 14, fontWeight: '600', color: '#2c3e50', marginBottom: 12 },
  studentRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#ecf0f1',
  },
  studentInfo: { flex: 1 },
  studentName: { fontSize: 13, fontWeight: '600', color: '#2c3e50' },
  studentRoll: { fontSize: 11, color: '#7f8c8d', marginTop: 2 },
  studentStatus: {
    width: 36,
    height: 36,
    borderRadius: 18,
    justifyContent: 'center',
    alignItems: 'center',
  },
  statusPresent: { backgroundColor: '#d4edda' },
  statusAbsent: { backgroundColor: '#f8d7da' },
  statusLetter: { fontSize: 14, fontWeight: 'bold', color: '#2c3e50' },

  // Submitted section
  submittedSection: {
    backgroundColor: '#fff',
    padding: 12,
    borderRadius: 10,
    elevation: 1,
    shadowColor: '#000',
    shadowOpacity: 0.03,
    shadowRadius: 2,
    marginBottom: 12
  },
  submittedLabel: {
    fontSize: 11,
    color: '#7f8c8d',
    textTransform: 'uppercase',
    fontWeight: '600',
    marginBottom: 6,
  },
  submittedValue: { fontSize: 13, fontWeight: '600', color: '#2c3e50' },

  // Review section
  reviewSection: {
    backgroundColor: '#f1f4f6',
    padding: 12,
    borderRadius: 10,
    borderLeftWidth: 4,
    borderLeftColor: '#0f5f73',
    marginBottom: 12
  },
  reviewLabel: { fontSize: 10, color: '#7f8c8d', textTransform: 'uppercase', fontWeight: '600', marginBottom: 4 },
  reviewValue: { fontSize: 13, fontWeight: 'bold', color: '#2c3e50' },

  // Rejection Review
  rejectionReviewSection: {
    backgroundColor: '#fff5f5',
    padding: 12,
    borderRadius: 10,
    borderLeftWidth: 4,
    borderLeftColor: '#e74c3c',
    marginBottom: 12
  },
  rejectionReviewTitle: { fontSize: 11, color: '#e74c3c', fontWeight: 'bold', textTransform: 'uppercase', marginBottom: 4 },
  rejectionReviewValue: { fontSize: 13, color: '#c0392b', fontStyle: 'italic' },

  // Action bar
  actionBar: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: '#fff',
    paddingHorizontal: 12,
    paddingVertical: 12,
    paddingBottom: 24,
    flexDirection: 'row',
    gap: 8,
    borderTopWidth: 1,
    borderTopColor: '#ecf0f1',
  },
  actionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 14,
    borderRadius: 8,
    gap: 6,
  },
  declineBtn: { backgroundColor: '#e74c3c' },
  approveBtn: { backgroundColor: '#27ae60' },
  actionText: { color: '#fff', fontSize: 14, fontWeight: '600' },

  // Rejection Modal
  rejectionOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20
  },
  rejectionContent: {
    width: '100%',
    backgroundColor: '#fff',
    borderRadius: 12,
    padding: 20,
    elevation: 5
  },
  rejectionTitle: {
    fontSize: 18,
    fontWeight: 'bold',
    color: '#2c3e50',
    marginBottom: 8
  },
  rejectionSub: {
    fontSize: 13,
    color: '#7f8c8d',
    marginBottom: 16
  },
  rejectionInput: {
    backgroundColor: '#f8f9fa',
    borderRadius: 8,
    padding: 12,
    height: 100,
    textAlignVertical: 'top',
    borderWidth: 1,
    borderColor: '#e9ecef',
    marginBottom: 20
  },
  rejectionActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 12
  },
  cancelActionBtn: {
    paddingVertical: 10,
    paddingHorizontal: 16
  },
  cancelActionText: {
    color: '#7f8c8d',
    fontWeight: '600'
  },
  confirmRejectBtn: {
    backgroundColor: '#e74c3c',
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: 6
  },
  confirmRejectText: {
    color: '#fff',
    fontWeight: '600'
  },
  disabledBtn: {
    opacity: 0.5
  }
});

export default AttendanceManagementScreen;
