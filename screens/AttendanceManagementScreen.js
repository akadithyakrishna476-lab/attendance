import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import {
  collection,
  doc,
  onSnapshot,
  orderBy,
  query,
  updateDoc
} from 'firebase/firestore';
import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { db } from '../firebase/firebaseConfig';

const AttendanceManagementScreen = () => {
  const router = useRouter();
  const { dept, year } = useLocalSearchParams();
  const [loading, setLoading] = useState(true);
  const [attendanceSessions, setAttendanceSessions] = useState([]);

  useEffect(() => {
    // Prevent immediate navigation during initial mount if params are temporarily unavailable
    if (!dept || !year) {
      const timer = setTimeout(() => {
        if (!dept || !year) {
          Alert.alert('Error', 'Class parameters not found. Please try again.');
          router.back();
        }
      }, 2000); // 2 second grace period for deep links or slow param hydration
      return () => clearTimeout(timer);
    }

    let isMounted = true;
    const sessionsRef = collection(db, 'attendance', dept, String(year), 'sessions');
    const q = query(sessionsRef, orderBy('date', 'desc'));

    const unsubscribe = onSnapshot(q, (snapshot) => {
      if (!isMounted) return;
      const sessions = snapshot.docs.map(doc => ({
        id: doc.id,
        ...doc.data()
      }));
      setAttendanceSessions(sessions);
      setLoading(false);
    }, (error) => {
      console.error('Error fetching attendance:', error);
      if (isMounted) setLoading(false);
    });

    return () => {
      isMounted = false;
      unsubscribe();
    };
  }, [dept, year]);

  const handleAction = async (sessionId, status) => {
    try {
      const sessionRef = doc(db, 'attendance', dept, String(year), 'sessions', sessionId);
      await updateDoc(sessionRef, { status });
      Alert.alert('Success', `Attendance ${status} successfully`);
    } catch (error) {
      console.error('Error updating status:', error);
      Alert.alert('Error', 'Failed to update status');
    }
  };

  const getStatusColor = (status) => {
    switch (status) {
      case 'approved': return '#27ae60';
      case 'rejected': return '#e74c3c';
      case 'locked': return '#2c3e50';
      default: return '#f39c12'; // submitted
    }
  };

  const renderSessionItem = ({ item }) => {
    const { present, absent, leave } = item.attendance || { present: 0, absent: 0, leave: 0 };
    const total = present + absent + (leave || 0);
    const percentage = total > 0 ? ((present / total) * 100).toFixed(1) : '0';

    return (
      <View style={styles.sessionCard}>
        <View style={styles.sessionHeader}>
          <View>
            <Text style={styles.subjectName}>{item.subject}</Text>
            <Text style={styles.sessionDate}>{item.date}</Text>
          </View>
          <View style={[styles.statusBadge, { backgroundColor: getStatusColor(item.status) }]}>
            <Text style={styles.statusText}>{item.status?.toUpperCase()}</Text>
          </View>
        </View>

        <View style={styles.statsContainer}>
          <View style={styles.statItem}>
            <Text style={styles.statValue}>{present}</Text>
            <Text style={styles.statLabel}>Present</Text>
          </View>
          <View style={styles.statItem}>
            <Text style={[styles.statValue, { color: '#e74c3c' }]}>{absent}</Text>
            <Text style={styles.statLabel}>Absent</Text>
          </View>
          <View style={styles.statItem}>
            <Text style={[styles.statValue, { color: '#3498db' }]}>{percentage}%</Text>
            <Text style={styles.statLabel}>Attendance</Text>
          </View>
        </View>

        <View style={styles.subInfo}>
          <Text style={styles.submittedBy}>By: {item.submittedBy}</Text>
        </View>

        {item.status === 'submitted' && (
          <View style={styles.actionRow}>
            <TouchableOpacity
              style={[styles.actionBtn, styles.approveBtn]}
              onPress={() => handleAction(item.id, 'approved')}
            >
              <Ionicons name="checkmark" size={16} color="#fff" />
              <Text style={styles.actionBtnText}>Approve</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.actionBtn, styles.rejectBtn]}
              onPress={() => handleAction(item.id, 'rejected')}
            >
              <Ionicons name="close" size={16} color="#fff" />
              <Text style={styles.actionBtnText}>Reject</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.actionBtn, styles.lockBtn]}
              onPress={() => handleAction(item.id, 'locked')}
            >
              <Ionicons name="lock-closed" size={16} color="#fff" />
              <Text style={styles.actionBtnText}>Lock</Text>
            </TouchableOpacity>
          </View>
        )}
      </View>
    );
  };

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color="#0f5f73" />
      </View>
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backButton}>
          <Ionicons name="arrow-back" size={24} color="#fff" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Attendance History</Text>
        <Text style={styles.headerSub}>{dept} - {year}</Text>
      </View>

      <FlatList
        data={attendanceSessions}
        renderItem={renderSessionItem}
        keyExtractor={item => item.id}
        contentContainerStyle={styles.listContent}
        ListEmptyComponent={
          <View style={styles.emptyContainer}>
            <Ionicons name="document-text-outline" size={60} color="#bdc3c7" />
            <Text style={styles.emptyText}>No attendance records found for this class.</Text>
          </View>
        }
      />
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f8f9fa' },
  header: { backgroundColor: '#0f5f73', padding: 20, paddingTop: 10 },
  backButton: { marginBottom: 10 },
  headerTitle: { fontSize: 20, fontWeight: 'bold', color: '#fff' },
  headerSub: { fontSize: 13, color: '#e6f0f4', marginTop: 4 },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  listContent: { padding: 15 },
  sessionCard: { backgroundColor: '#fff', borderRadius: 12, padding: 16, marginBottom: 15, elevation: 2, shadowColor: '#000', shadowOpacity: 0.05, shadowRadius: 5 },
  sessionHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 15 },
  subjectName: { fontSize: 16, fontWeight: 'bold', color: '#2c3e50' },
  sessionDate: { fontSize: 12, color: '#7f8c8d', marginTop: 2 },
  statusBadge: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6 },
  statusText: { color: '#fff', fontSize: 10, fontWeight: 'bold' },
  statsContainer: { flexDirection: 'row', justifyContent: 'space-around', borderTopWidth: 1, borderBottomWidth: 1, borderColor: '#f1f1f1', paddingVertical: 12, marginBottom: 10 },
  statItem: { alignItems: 'center' },
  statValue: { fontSize: 18, fontWeight: 'bold', color: '#2ecc71' },
  statLabel: { fontSize: 10, color: '#95a5a6', marginTop: 2, textTransform: 'uppercase' },
  subInfo: { marginBottom: 15 },
  submittedBy: { fontSize: 11, color: '#95a5a6', fontStyle: 'italic' },
  actionRow: { flexDirection: 'row', justifyContent: 'space-between', borderTopWidth: 1, borderTopColor: '#f1f1f1', paddingTop: 12 },
  actionBtn: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', paddingVertical: 8, borderRadius: 6, marginHorizontal: 4 },
  approveBtn: { backgroundColor: '#27ae60' },
  rejectBtn: { backgroundColor: '#e74c3c' },
  lockBtn: { backgroundColor: '#2c3e50' },
  actionBtnText: { color: '#fff', fontSize: 11, fontWeight: '600', marginLeft: 4 },
  emptyContainer: { alignItems: 'center', marginTop: 100 },
  emptyText: { marginTop: 15, color: '#95a5a6', textAlign: 'center', paddingHorizontal: 40 }
});

export default AttendanceManagementScreen;
