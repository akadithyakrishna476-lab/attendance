import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useRouter } from 'expo-router';
import { collection, doc, getDoc, onSnapshot, updateDoc, writeBatch } from 'firebase/firestore';
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { auth, db } from '../firebase/firebaseConfig';
import { fetchUserRole } from '../utils/authHelpers';

const formatDateTime = (timestamp) => {
  if (!timestamp) return '';
  const date = timestamp?.toDate ? timestamp.toDate() : new Date(timestamp);
  if (!date || Number.isNaN(date.getTime())) return '';

  const day = String(date.getDate()).padStart(2, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const year = date.getFullYear();

  let hours = date.getHours();
  const minutes = String(date.getMinutes()).padStart(2, '0');
  const ampm = hours >= 12 ? 'PM' : 'AM';
  hours = hours % 12;
  hours = hours ? hours : 12;
  const strTime = `${hours}:${minutes} ${ampm}`;

  return `${day}/${month}/${year} ${strTime}`;
};

const NotificationsScreen = () => {
  const router = useRouter();
  const [notifications, setNotifications] = useState([]);
  const [userRole, setUserRole] = useState(null);
  const [crYear, setCrYear] = useState(null);
  const [loading, setLoading] = useState(true);
  const [sessionVisibleIds] = useState(new Set());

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

  const markAllRead = async (items) => {
    try {
      const unreadItems = items.filter(n => !n.read);
      if (unreadItems.length === 0) return;

      const batch = writeBatch(db);
      unreadItems.forEach((n) => {
        const docRef = doc(db, 'notifications', n.id);
        batch.update(docRef, { read: true });
      });
      await batch.commit();
    } catch (error) {
      console.error('Failed to mark all as read', error);
    }
  };

  const hasMarkedReadRef = React.useRef(false);

  useEffect(() => {
    // Sync visible notifications to track which ones should stay in view for this session
    visibleNotifications.forEach(n => {
      if (!n.read) sessionVisibleIds.add(n.id);
    });

    // Removed automatic markAllRead to respect manual "marking as read" requirement
  }, [visibleNotifications, loading]);

  useEffect(() => {
    const user = auth.currentUser;
    if (!user) return undefined;

    let unsub = null;
    let isMounted = true;

    const init = async () => {
      try {
        setLoading(true);
        // 1. Fetch Role
        const { role } = await fetchUserRole(user.uid, user.email);
        if (!isMounted) return;
        setUserRole(role);

        // 2. Fetch CR Metadata (if applicable)
        const roleCanonical = getCanonicalRole(role);
        if (roleCanonical === 'rep') {
          // Try storage first for speed
          const storedCRData = await AsyncStorage.getItem('crData');
          if (storedCRData && isMounted) {
            const data = JSON.parse(storedCRData);
            setCrYear(data.currentYear || data.year);
          }

          // Double check or backfill from Firestore if missing
          try {
            const userDoc = await getDoc(doc(db, 'users', user.uid));
            if (userDoc.exists() && isMounted) {
              const uData = userDoc.data();
              const liveYear = uData.crYear || uData.currentYear || uData.year;
              if (liveYear) setCrYear(liveYear);
            }
          } catch (err) {
            console.warn('Metadata double-check failed', err);
          }
        }

        // 3. Start Notification Listener
        unsub = onSnapshot(collection(db, 'notifications'), (snap) => {
          const items = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
          if (isMounted) {
            setNotifications(items);
            setLoading(false);
          }
        }, (err) => {
          console.error('Notification listener error:', err);
          if (isMounted) setLoading(false);
        });
      } catch (e) {
        console.warn('Notifications load failed:', e.message);
        if (isMounted) setLoading(false);
      }
    };

    init();

    return () => {
      isMounted = false;
      if (unsub) unsub();
    };
  }, [auth.currentUser?.uid]);


  const visibleNotifications = React.useMemo(() => {
    const userRoleCanonical = getCanonicalRole(userRole);
    const userYearStr = normalizeYear(crYear);

    return notifications
      .filter((n) => {
        // Deletion check (faculty only)
        if (userRoleCanonical === 'faculty') {
          if (n.facultyDeleted) return false;
          if (n.facultyUid && n.facultyUid !== auth.currentUser?.uid) return false;
        }

        const targetRoleCanonical = getCanonicalRole(n.recipientRole);
        if (!auth.currentUser) return false;

        let isMatch = false;
        if (n.recipientUid && n.recipientUid === auth.currentUser.uid) {
          isMatch = true;
        } else if (targetRoleCanonical && userRoleCanonical && targetRoleCanonical === userRoleCanonical) {
          isMatch = true;
        } else if (n.recipient === 'all') {
          isMatch = true;
        }

        if (!isMatch) return false;

        // Year-based filtering for CRs
        if (userRoleCanonical === 'rep') {
          const notificationYearStr = normalizeYear(n.targetYear);
          if (!notificationYearStr || notificationYearStr === 'all') {
            // allow
          } else if (notificationYearStr !== userYearStr) {
            return false;
          }
        }

        // Final status filtering: show unread OR those unread at start of session
        if (n.read && !sessionVisibleIds.has(n.id)) return false;

        return true;
      })
      .sort((a, b) => {
        const ta = a.timestamp && a.timestamp.toDate ? a.timestamp.toDate().getTime() : (a.timestamp || 0);
        const tb = b.timestamp && b.timestamp.toDate ? b.timestamp.toDate().getTime() : (b.timestamp || 0);
        return tb - ta;
      });
  }, [notifications, userRole, crYear]);

  const markAsRead = async (item) => {
    try {
      if (!item.id) return;
      const ref = doc(db, 'notifications', item.id);
      await updateDoc(ref, { read: true });

      if (item.type === 'announcement') {
        router.push({ pathname: '/send-announcement', params: { mode: 'view' } });
      }
    } catch (e) {
      console.warn('Failed to mark read', e);
    }
  };

  const renderItem = ({ item }) => (
    <View style={styles.notificationWrapper}>
      <TouchableOpacity
        style={styles.item}
        onPress={() => markAsRead(item)}
      >
        <View style={styles.headerRow}>
          <Text style={styles.itemTitle}>{item.title || 'Notification'}</Text>
          {!item.read && <View style={styles.unreadDot} />}
        </View>
        <Text style={styles.itemBody}>{item.body}</Text>
        <Text style={styles.itemTime}>{formatDateTime(item.timestamp)}</Text>
      </TouchableOpacity>
    </View>
  );

  return (
    <SafeAreaView style={styles.container}>
      <Text style={styles.title}>Notifications</Text>
      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color="#0f5f73" />
        </View>
      ) : visibleNotifications.length === 0 ? (
        <View style={styles.center}>
          <Ionicons name="notifications-off-outline" size={48} color="#bdc3c7" />
          <Text style={styles.sub}>No new notifications</Text>
        </View>
      ) : (
        <FlatList
          data={visibleNotifications}
          keyExtractor={(i) => i.id}
          renderItem={renderItem}
          contentContainerStyle={{ padding: 12, paddingBottom: 40 }}
        />
      )}
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f8f9fa' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 22, fontWeight: '700', color: '#0f5f73', padding: 20, paddingBottom: 10 },
  sub: { marginTop: 8, color: '#7f8c8d', fontSize: 16 },
  notificationWrapper: {
    marginBottom: 10,
    backgroundColor: '#ffffff',
    borderRadius: 12,
    elevation: 2,
    shadowColor: '#000',
    shadowOpacity: 0.08,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
  },
  item: { padding: 16 },
  headerRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 },
  itemTitle: { fontSize: 16, fontWeight: '600', color: '#2c3e50', flex: 1 },
  unreadDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#e74c3c' },
  itemBody: { fontSize: 14, color: '#576b70', marginTop: 4, marginBottom: 8 },
  itemTime: { fontSize: 12, color: '#95a5a6' },
});

export default NotificationsScreen;
