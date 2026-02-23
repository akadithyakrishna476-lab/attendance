import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import {
    collection,
    doc,
    getDoc,
    getDocs,
    onSnapshot,
    query,
    serverTimestamp,
    setDoc,
    where
} from 'firebase/firestore';
import { useCallback, useEffect, useState } from 'react';
import {
    ActivityIndicator,
    Alert,
    FlatList,
    ScrollView,
    StyleSheet,
    Text,
    TouchableOpacity,
    View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { auth, db } from '../firebase/firebaseConfig';

const ARRIVAL_STATUSES = [
    { label: 'ARRIVED', value: 'ARRIVED', color: '#2ecc71' },
    { label: 'NOT ARRIVED', value: 'NOT_ARRIVED', color: '#e74c3c' },
];

const CLASS_STATUSES = [
    { label: 'ONGOING', value: 'ONGOING', color: '#3498db' },
    { label: 'FREE', value: 'FREE', color: '#9b59b6' },
];

const YEARS = ['Year 1', 'Year 2', 'Year 3', 'Year 4'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// Helper to get department code (consistent with TimetableScreen)
const getDepartmentCode = (deptName, deptId) => {
    const safe = (val, fallback = '') => {
        if (val === undefined || val === null) return fallback;
        const s = String(val).trim();
        if (s === 'undefined' || s === 'null' || s === '') return fallback;
        return s;
    };

    const sName = safe(deptName, null);
    const sId = safe(deptId, null);

    if (!sName) return sId || 'GEN';
    const name = sName.toLowerCase();
    if (name.includes('computer science') || name.includes('cse')) return 'CSE';
    if (name.includes('information technology') || name.includes('it')) return 'IT';
    if (name.includes('electronics') || name.includes('ece') || name.includes('communication')) return 'ECE';
    if (name.includes('electrical') || name.includes('eee')) return 'EEE';
    if (name.includes('mechanical') || name.includes('mech')) return 'MECH';
    if (name.includes('civil')) return 'CIVIL';
    if (name.includes('artificial intelligence') || name.includes('ai')) return 'AI/ML';
    if (name.includes('data science')) return 'DS';
    return sId || sName.split(' ')[0].toUpperCase();
};

const normalizeYearName = (year) => {
    if (!year) return 'Year 1';
    const s = String(year).trim();
    if (s === 'undefined' || s === 'null' || s === '') return 'Year 1';

    const y = s.toLowerCase().replace(/_/g, ' ');
    if (y === 'year 1' || y.includes('year 1') || y === '1' || y === 'first year') return 'Year 1';
    if (y === 'year 2' || y.includes('year 2') || y === '2' || y === 'second year') return 'Year 2';
    if (y === 'year 3' || y.includes('year 3') || y === '3' || y === 'third year') return 'Year 3';
    if (y === 'year 4' || y.includes('year 4') || y === '4' || y === 'fourth year') return 'Year 4';
    return 'Year 1';
};

/**
 * Robustly converts a time string (e.g., "9:30", "10:30", "1:30") into total minutes from midnight.
 * Handles both 12h and 24h formats reasonably for sorting.
 */
const parseTimeToMinutes = (timeStr) => {
    if (!timeStr) return 0;
    try {
        const cleanStr = timeStr.toString().trim().toUpperCase();
        const [time, modifier] = cleanStr.split(/\s+/);
        let [hours, minutes] = time.split(':').map(Number);

        if (isNaN(hours)) return 0;
        if (isNaN(minutes)) minutes = 0;

        // Simple 12h handling if AM/PM is explicitly present
        if (modifier === 'PM' && hours < 12) hours += 12;
        if (modifier === 'AM' && hours === 12) hours = 0;

        // Heuristic: If hours are small (1-7) and no modifier, assume PM (e.g. 1:30 -> 13:30)
        if (!modifier && hours >= 1 && hours <= 7) hours += 12;

        return (hours * 60) + minutes;
    } catch (e) {
        return 0;
    }
};

const ClassStatusScreen = () => {
    const router = useRouter();
    const [loading, setLoading] = useState(true);
    const [userRole, setUserRole] = useState(null);
    const [userDept, setUserDept] = useState(null);
    const [userYear, setUserYear] = useState(null);
    const [selectedYear, setSelectedYear] = useState('Year 1');
    const [timetableSlots, setTimetableSlots] = useState([]);
    const [todayDate, setTodayDate] = useState('');
    const [currentTimeMinutes, setCurrentTimeMinutes] = useState(() => {
        const now = new Date();
        return (now.getHours() * 60) + now.getMinutes();
    });

    useEffect(() => {
        const now = new Date();
        const year = now.getFullYear();
        const month = String(now.getMonth() + 1).padStart(2, '0');
        const day = String(now.getDate()).padStart(2, '0');
        setTodayDate(`${year}-${month}-${day}`);
        initializeUser();

        // Update current time every 30 seconds to trigger re-filtering/UI refreshes
        const timer = setInterval(() => {
            const d = new Date();
            setCurrentTimeMinutes((d.getHours() * 60) + d.getMinutes());
        }, 30000);

        return () => clearInterval(timer);
    }, []);

    const initializeUser = async () => {
        try {
            const user = auth.currentUser;
            if (!user) {
                // Auth not yet initialized — do not navigate away; just stop loading
                setLoading(false);
                return;
            }

            const userDoc = await getDoc(doc(db, 'users', user.uid));
            if (!userDoc.exists()) {
                setLoading(false);
                return;
            }

            const userData = userDoc.data();
            const isRep = userData.role === 'class_representative' || userData.role === 'cr';
            const role = isRep ? 'REP' : 'FACULTY';
            setUserRole(role);

            if (role === 'REP') {
                const years = ['year_1', 'year_2', 'year_3', 'year_4'];
                const deptCodes = new Set();
                if (userData.departmentId) deptCodes.add(userData.departmentId);
                ['IT', 'CSE', 'ECE', 'EEE', 'MECH', 'CIVIL', 'AI', 'DS', 'AIML'].forEach(d => deptCodes.add(d));

                let foundAssignment = false;
                let deptName = null;
                let deptId = null;
                let finalYear = null;

                for (const yearPath of years) {
                    for (const code of deptCodes) {
                        try {
                            const subColName = `department_${code}`;
                            const q = query(
                                collection(db, 'classrepresentative', yearPath, subColName),
                                where('email', '==', user.email)
                            );
                            const snap = await getDocs(q);

                            if (!snap.empty) {
                                const crData = snap.docs[0].data();
                                const yearNum = parseInt(yearPath.replace('year_', ''), 10);
                                finalYear = `Year ${yearNum}`;
                                deptName = crData.departmentName || code;
                                deptId = code;
                                foundAssignment = true;
                                break;
                            }
                        } catch (err) { }
                    }
                    if (foundAssignment) break;
                }

                if (foundAssignment) {
                    const dept = getDepartmentCode(deptName, deptId);
                    const normYear = normalizeYearName(finalYear);
                    setUserDept(dept);
                    setUserYear(normYear);
                    setSelectedYear(normYear);
                } else {
                    const dept = getDepartmentCode(userData.departmentName || userData.department, userData.departmentId);
                    const normYear = normalizeYearName(userData.year);
                    setUserDept(dept);
                    setUserYear(normYear);
                    setSelectedYear(normYear);
                }
            } else {
                const facultyRef = doc(db, 'faculty', user.uid);
                const facultySnap = await getDoc(facultyRef);
                if (facultySnap.exists()) {
                    const fData = facultySnap.data();
                    const dept = getDepartmentCode(fData.departmentName || fData.department, fData.departmentId);
                    setUserDept(dept);
                }
            }
            setLoading(false);
        } catch (error) {
            console.error('Error initializing user:', error);
            setLoading(false);
        }
    };

    useFocusEffect(
        useCallback(() => {
            let isMounted = true;
            let cleanup;
            if (todayDate && (userRole === 'REP' ? (userDept && selectedYear) : true)) {
                const startFetch = async () => {
                    cleanup = await fetchTimetableAndStatuses(isMounted);
                };
                startFetch();
            }
            return () => {
                isMounted = false;
                if (cleanup && typeof cleanup === 'function') cleanup();
            };
        }, [userRole, userDept, selectedYear, todayDate, currentTimeMinutes])
    );

    const fetchTimetableAndStatuses = async (isMounted) => {
        try {
            if (isMounted) setLoading(true);
            const now = new Date();
            const dayName = DAYS[now.getDay()];

            if (dayName === 'Sunday') {
                setTimetableSlots([]);
                setLoading(false);
                return;
            }

            if (!userDept || !selectedYear) {
                setLoading(false);
                return;
            }

            const slotsRef = collection(db, 'timetable', userDept, selectedYear, dayName, 'slots');
            const unsubSlots = onSnapshot(slotsRef, (snapshot) => {
                if (!isMounted) return;
                let slots = snapshot.docs.map(d => ({
                    id: d.id,
                    ...d.data()
                }));

                // Phase 2 & 3: Role-based Filtering
                // Both Faculty and CR only see the current hour.
                // Faculty additionally only see marked classes.
                if (userRole === 'FACULTY' || userRole === 'REP') {
                    slots = slots.filter(slot => {
                        const start = parseTimeToMinutes(slot.startTime);
                        const end = parseTimeToMinutes(slot.endTime);
                        const isCurrentHour = currentTimeMinutes >= start && currentTimeMinutes <= end;

                        if (userRole === 'FACULTY') {
                            // Faculty: Marked only & Current hour only
                            const isMarked = !!slot.facultyArrivalStatus;
                            const isToday = slot.statusDate === todayDate;
                            return isCurrentHour && isMarked && isToday;
                        } else {
                            // CR (REP): Current hour only
                            return isCurrentHour;
                        }
                    });
                }

                slots.sort((a, b) => parseTimeToMinutes(a.startTime) - parseTimeToMinutes(b.startTime));
                setTimetableSlots(slots);
            });

            if (isMounted) setLoading(false);
            return () => unsubSlots();
        } catch (error) {
            console.error('Error fetching data:', error);
            setLoading(false);
        }
    };

    const markStatus = async (slot, arrivalStatus) => {
        if (userRole !== 'REP') return;

        try {
            const now = new Date();
            const dayName = DAYS[now.getDay()];
            const docRef = doc(db, 'timetable', userDept, selectedYear, dayName, 'slots', slot.id);

            // Time restriction check
            const currentMinutes = (now.getHours() * 60) + now.getMinutes();
            const slotStartMinutes = parseTimeToMinutes(slot.startTime);
            const slotEndMinutes = parseTimeToMinutes(slot.endTime);

            if (currentMinutes < slotStartMinutes || currentMinutes > slotEndMinutes) {
                Alert.alert('Access Denied', 'You can mark status only during the scheduled class time.');
                return;
            }

            if (slot.facultyArrivalStatus === arrivalStatus) {
                await setDoc(docRef, {
                    facultyArrivalStatus: null,
                    classStatus: null,
                    statusDate: null,
                    statusMarkedBy: null,
                    statusMarkedAt: null,
                    lastUpdated: serverTimestamp()
                }, { merge: true });
                Alert.alert('Success', 'Status cleared');
                return;
            }

            let currentClassStatus = 'BUSY';
            if (arrivalStatus === 'NOT_ARRIVED') {
                currentClassStatus = 'FREE';
            } else if (arrivalStatus === 'LATE') {
                currentClassStatus = 'LATE';
            }

            const slotData = {
                facultyArrivalStatus: arrivalStatus,
                classStatus: currentClassStatus,
                statusDate: todayDate,
                statusMarkedBy: auth.currentUser?.uid || null,
                statusMarkedAt: new Date().toISOString(),
                lastUpdated: serverTimestamp()
            };

            await setDoc(docRef, slotData, { merge: true });
            Alert.alert('Success', 'Status marked successfully');
        } catch (error) {
            console.error('Error marking status:', error);
            Alert.alert('Error', 'Failed to mark status');
        }
    };

    const renderSlotItem = ({ item }) => {
        let status = item;
        if (status.statusDate && status.statusDate !== todayDate) {
            status = {
                ...item,
                facultyArrivalStatus: null,
                classStatus: null,
                statusMarkedBy: null,
                statusMarkedAt: null
            };
        }

        const isMarked = !!status.facultyArrivalStatus;
        const now = new Date();
        const currentMinutes = (now.getHours() * 60) + now.getMinutes();
        const slotStartMinutes = parseTimeToMinutes(item.startTime);
        const slotEndMinutes = parseTimeToMinutes(item.endTime);
        const isTimeValid = currentMinutes >= slotStartMinutes && currentMinutes <= slotEndMinutes;

        if (userRole === 'FACULTY') {
            if (isMarked) {
                let badgeColor = '#10B981';
                if (status.classStatus === 'FREE') badgeColor = '#EF4444';
                if (status.classStatus === 'LATE') badgeColor = '#F1C40F';

                return (
                    <View style={styles.card}>
                        <View style={styles.cardHeader}>
                            <View style={{ flex: 1, marginRight: 10 }}>
                                <Text style={styles.periodLabel}>{item.timeSlot}</Text>
                                <Text style={styles.subjectText}>{item.subjectName}</Text>
                                <Text style={styles.facultyNameText}>{item.facultyName || 'Faculty not assigned'}</Text>
                            </View>
                        </View>
                        <View style={styles.cardBody}>
                            <Text style={styles.label}>Current Class Status:</Text>
                            <View style={[styles.bigStatusBadge, { backgroundColor: badgeColor }]}>
                                <Text style={styles.bigStatusText}>{status.classStatus}</Text>
                            </View>
                            <Text style={styles.timestampText}>
                                Last updated: {new Date(status.statusMarkedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                            </Text>
                        </View>
                    </View>
                );
            } else {
                return (
                    <View style={styles.card}>
                        <View style={styles.cardHeader}>
                            <View style={{ flex: 1, marginRight: 10 }}>
                                <Text style={styles.periodLabel}>{item.timeSlot}</Text>
                                <Text style={styles.subjectText}>{item.subjectName}</Text>
                                <Text style={styles.facultyNameText}>{item.facultyName || 'Faculty not assigned'}</Text>
                            </View>
                        </View>
                        <View style={styles.cardBody}>
                            <View style={styles.pendingContainer}>
                                <Ionicons name="time-outline" size={20} color="#95a5a6" />
                                <Text style={styles.pendingText}>Waiting for Rep update...</Text>
                            </View>
                        </View>
                    </View>
                );
            }
        }

        return (
            <View style={styles.card}>
                <View style={styles.cardHeader}>
                    <View style={{ flex: 1, marginRight: 10 }}>
                        <Text style={styles.periodLabel}>{item.timeSlot}</Text>
                        <Text style={styles.subjectText}>{item.subjectName}</Text>
                        <Text style={styles.facultyNameText}>{item.facultyName || 'Faculty not assigned'}</Text>
                    </View>
                    {isMarked && (
                        <View style={styles.markedBadge}>
                            <Text style={styles.statusAlreadyMarkedText}>Status already marked</Text>
                            <Text style={styles.markedText}>By Year Rep</Text>
                        </View>
                    )}
                </View>
                <View style={styles.cardBody}>
                    <Text style={styles.label}>Faculty Arrival Status:</Text>
                    <View style={styles.statusRow}>
                        {ARRIVAL_STATUSES.map((s) => {
                            const isActive = status?.facultyArrivalStatus === s.value;
                            return (
                                <TouchableOpacity
                                    key={s.value}
                                    disabled={userRole !== 'REP' || !isTimeValid}
                                    style={[
                                        styles.statusButton,
                                        { borderColor: s.color },
                                        isActive && { backgroundColor: s.color },
                                        !isTimeValid && styles.disabledButton
                                    ]}
                                    onPress={() => markStatus(item, s.value)}
                                >
                                    <Text style={[styles.statusButtonText, isActive && { color: '#fff' }, !isTimeValid && { color: '#bdc3c7' }]}>
                                        {s.label}
                                    </Text>
                                </TouchableOpacity>
                            );
                        })}
                    </View>
                    {!isTimeValid && userRole === 'REP' && (
                        <View style={styles.timeWarningContainer}>
                            <Ionicons name="alert-circle-outline" size={16} color="#e67e22" />
                            <Text style={styles.timeWarningText}>You can mark status only during the scheduled class time.</Text>
                        </View>
                    )}
                    {isMarked && userRole === 'REP' && (
                        <View style={styles.classStatusContainer}>
                            <Text style={styles.label}>Class Status Result:</Text>
                            <View style={[styles.classStatusBadge, { backgroundColor: status.classStatus === 'FREE' ? '#EF4444' : (status.classStatus === 'LATE' ? '#F1C40F' : '#10B981') }]}>
                                <Text style={styles.classStatusText}>{status.classStatus}</Text>
                            </View>
                        </View>
                    )}
                </View>
            </View>
        );
    };

    if (loading) {
        return (
            <View style={styles.center}>
                <ActivityIndicator size="large" color="#16a085" />
            </View>
        );
    }

    return (
        <SafeAreaView style={styles.container}>
            <View style={styles.header}>
                <TouchableOpacity onPress={() => router.back()} style={styles.backButton}>
                    <Ionicons name="arrow-back" size={24} color="#fff" />
                </TouchableOpacity>
                <View>
                    <Text style={styles.headerTitle}>Daily Class Status</Text>
                    <Text style={styles.headerSubTitle}>{todayDate}</Text>
                </View>
            </View>
            <View style={styles.filterSection}>
                {userRole === 'REP' ? (
                    <Text style={styles.infoText}>Marking status for {userDept} - {userYear}</Text>
                ) : (
                    <Text style={styles.infoText}>Your assigned classes for today</Text>
                )}
                {userRole === 'FACULTY' && (
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.yearSelector}>
                        {YEARS.map((y) => (
                            <TouchableOpacity
                                key={y}
                                style={[styles.yearButton, selectedYear === y && styles.yearButtonActive]}
                                onPress={() => setSelectedYear(y)}
                            >
                                <Text style={[styles.yearButtonText, selectedYear === y && styles.yearButtonTextActive]}>{y}</Text>
                            </TouchableOpacity>
                        ))}
                    </ScrollView>
                )}
            </View>
            {timetableSlots.length === 0 ? (
                <View style={styles.emptyContainer}>
                    <Ionicons name="calendar-outline" size={64} color="#ccc" />
                    <Text style={styles.emptyText}>No classes scheduled for today.</Text>
                </View>
            ) : (
                <FlatList
                    data={timetableSlots}
                    keyExtractor={(item) => item.id}
                    renderItem={renderSlotItem}
                    contentContainerStyle={styles.listContent}
                />
            )}
        </SafeAreaView>
    );
};

const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: '#f8f9fa' },
    header: { backgroundColor: '#16a085', padding: 20, flexDirection: 'row', alignItems: 'center' },
    backButton: { marginRight: 15 },
    headerTitle: { fontSize: 20, fontWeight: 'bold', color: '#fff' },
    headerSubTitle: { fontSize: 14, color: '#e0f2f1' },
    center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
    filterSection: { padding: 15, backgroundColor: '#fff', borderBottomWidth: 1, borderBottomColor: '#eee' },
    infoText: { fontSize: 14, color: '#2c3e50', fontWeight: '600', marginBottom: 10 },
    yearSelector: { flexDirection: 'row' },
    yearButton: { paddingHorizontal: 15, paddingVertical: 8, borderRadius: 20, backgroundColor: '#f1f2f6', marginRight: 10 },
    yearButtonActive: { backgroundColor: '#16a085' },
    yearButtonText: { fontSize: 12, color: '#7f8c8d' },
    yearButtonTextActive: { color: '#fff', fontWeight: 'bold' },
    listContent: { padding: 15 },
    card: { backgroundColor: '#fff', borderRadius: 12, padding: 15, marginBottom: 15, elevation: 3 },
    cardHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 15, borderBottomWidth: 1, borderBottomColor: '#f1f2f6', paddingBottom: 10 },
    periodLabel: { fontSize: 12, color: '#95a5a6', fontWeight: '600' },
    subjectText: { fontSize: 16, fontWeight: '700', color: '#2c3e50', marginTop: 2 },
    facultyNameText: { fontSize: 12, color: '#7f8c8d', fontWeight: '500', marginTop: 2 },
    markedBadge: { backgroundColor: '#e8f5e9', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, alignItems: 'flex-end' },
    statusAlreadyMarkedText: { fontSize: 10, color: '#e67e22', fontWeight: '700', marginBottom: 2 },
    markedText: { fontSize: 10, color: '#2e7d32', fontWeight: '600' },
    label: { fontSize: 13, color: '#7f8c8d', marginBottom: 10 },
    statusRow: { flexDirection: 'row', justifyContent: 'space-between' },
    statusButton: { flex: 1, paddingVertical: 10, borderRadius: 8, borderWidth: 1, alignItems: 'center', marginHorizontal: 4 },
    statusButtonText: { fontSize: 10, fontWeight: 'bold' },
    disabledButton: { opacity: 0.3, borderColor: '#ccc' },
    classStatusContainer: { marginTop: 15, flexDirection: 'row', alignItems: 'center' },
    classStatusBadge: { paddingHorizontal: 12, paddingVertical: 5, borderRadius: 15, marginLeft: 10 },
    classStatusText: { color: '#fff', fontSize: 12, fontWeight: 'bold' },
    emptyContainer: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 40 },
    emptyText: { marginTop: 15, fontSize: 16, color: '#95a5a6', textAlign: 'center' },
    bigStatusBadge: { paddingVertical: 12, borderRadius: 8, alignItems: 'center', justifyContent: 'center', marginTop: 5, marginBottom: 10 },
    bigStatusText: { fontSize: 18, fontWeight: 'bold', color: '#fff', letterSpacing: 1 },
    timestampText: { fontSize: 11, color: '#95a5a6', textAlign: 'right', fontStyle: 'italic' },
    pendingContainer: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', paddingVertical: 15, backgroundColor: '#f8f9fa', borderRadius: 8, borderWidth: 1, borderColor: '#e1e4e8', borderStyle: 'dashed' },
    pendingText: { marginLeft: 8, color: '#95a5a6', fontSize: 14, fontStyle: 'italic' },
    timeWarningContainer: { flexDirection: 'row', alignItems: 'center', marginTop: 12, backgroundColor: '#fff7ed', padding: 8, borderRadius: 6, borderWidth: 1, borderColor: '#ffedd5' },
    timeWarningText: { fontSize: 11, color: '#d97706', marginLeft: 6, fontWeight: '500' }
});

export default ClassStatusScreen;
