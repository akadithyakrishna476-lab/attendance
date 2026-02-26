import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useNavigation } from '@react-navigation/native';
import { useEffect, useRef, useState } from 'react';
import {
    ActivityIndicator,
    Alert,
    ScrollView,
    StyleSheet,
    Text,
    TouchableOpacity,
    View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { getJoiningYearForLevel } from '../constants/academicYear';
import { auth } from '../firebase/firebaseConfig';
import { loadAcademicYear } from '../utils/academicYearManager';
import {
    standardizeBatch,
    standardizeDept,
    standardizeSemester,
    standardizeYear,
    subscribeTimetableSubjects,
    subscribeToModuleCoverage,
    toggleModuleCompletion
} from '../utils/moduleProgressService';
import { resolveDeptCode } from '../utils/todoHelpers';

const ModuleCoverageScreen = () => {
    const navigation = useNavigation();

    const [loading, setLoading] = useState(true);
    const [subjects, setSubjects] = useState([]);       // from timetable
    const [progress, setProgress] = useState({});        // { subjectId: { module1..5, completedCount } }
    // Module coverage path params
    const [mcParams, setMcParams] = useState({ department: '', year: '', batch: '', semester: '' });
    const [toggling, setToggling] = useState(null);      // "subjectId_moduleNo"
    const [saveStatus, setSaveStatus] = useState('idle'); // 'idle' | 'saving' | 'saved'
    const [lastSyncTime, setLastSyncTime] = useState(null);
    const [syncedCount, setSyncedCount] = useState(0);

    const timetableUnsubRef = useRef(null);
    const progressUnsubRef = useRef(null);
    const isMounted = useRef(true);
    const saveTimerRef = useRef(null);

    useEffect(() => {
        isMounted.current = true;
        initScreen();
        return () => {
            isMounted.current = false;
            if (timetableUnsubRef.current) timetableUnsubRef.current();
            if (progressUnsubRef.current) progressUnsubRef.current();
            if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
        };
    }, []);

    const initScreen = async () => {
        try {
            setLoading(true);

            // 1. Get User Context from Firestore (Authoritative)
            const user = auth.currentUser;
            if (!user) {
                Alert.alert('Error', 'Please login to view coverage.');
                setLoading(false);
                return;
            }

            const userDoc = await getDoc(doc(db, 'users', user.uid));
            if (!userDoc.exists()) {
                Alert.alert('Error', 'User profile not found.');
                setLoading(false);
                return;
            }
            const userData = userDoc.data();

            // 2. Determine class parameters (Role-agnostic)
            let department = resolveDeptCode(userData.departmentCode || userData.advisedDept || userData.departmentId || userData.department || '');
            let batchYear = userData.advisedJoiningYear || userData.joiningYear || userData.batch || userData.year || null;
            let currentYear = userData.currentYear || null;

            // If it's a faculty/advisor, they might have advisedJoiningYear
            if (userData.role === 'faculty' || userData.isStaffAdvisor) {
                batchYear = userData.advisedJoiningYear || batchYear;
            }

            // Fallback for CRs if not in user doc (Legacy check)
            if (!department || !batchYear) {
                const crDataStr = await AsyncStorage.getItem('crData');
                const crData = crDataStr ? JSON.parse(crDataStr) : {};
                const deptCode = await AsyncStorage.getItem('departmentCode');
                department = department || standardizeDept(resolveDeptCode(deptCode || crData.departmentId || crData.departmentCode || ''));
                currentYear = currentYear || parseInt(crData.currentYear || (crData.year || '').replace('year_', '') || 1, 10);
                batchYear = batchYear || String(getJoiningYearForLevel(currentYear));
            }

            if (!department) {
                Alert.alert('Error', 'Could not determine your department.');
                setLoading(false);
                return;
            }

            // Ensure academic year is loaded from Firestore
            await loadAcademicYear();

            // Calculate cross-references
            // If we have batch but not currentYear, calculate currentYear
            if (batchYear && !currentYear) {
                const globalYear = getCurrentAcademicYear();
                currentYear = globalYear - parseInt(batchYear, 10) + 1;
            } else if (!batchYear && currentYear) {
                batchYear = String(getJoiningYearForLevel(currentYear));
            }

            // Final fallbacks to prevent crash
            currentYear = currentYear || 1;
            batchYear = batchYear || String(getJoiningYearForLevel(currentYear));

            const year = standardizeYear(currentYear);
            const batch = standardizeBatch(String(batchYear));
            const semester = standardizeSemester(userData.semesterId || userData.semester || '');

            setMcParams({ department, year, batch, semester });

            console.log(`[ModuleCoverage] (NEW CODE) Init details:`, { department, year, batch, semester, role: userData.role });

            // 3. Subscribe to timetable subjects (real-time collectionGroup)
            // No role-based filtering here - subscribeTimetableSubjects handles it
            timetableUnsubRef.current = subscribeTimetableSubjects(department, year, semester, batch, null, async (subs) => {
                if (!isMounted.current) return;

                console.log(`[ModuleCoverage] Received ${subs.length} subjects from timetable sync.`);
                setSubjects(subs);
                setSyncedCount(subs.length);
                setLastSyncTime(new Date());

                // If subjects exist, immediately hide loading. 
                // If they don't exist, we might still be loading or they truly don't exist.
                // The user wants to avoid "No subjects found" if they exist.
                setLoading(false);
            });

            // 4. Subscribe to module coverage (real-time)
            progressUnsubRef.current = subscribeToModuleCoverage(department, year, batch, semester, (progressList) => {
                if (!isMounted.current) return;
                const map = {};
                progressList.forEach(p => { map[p.id] = p; });
                setProgress(map);
            });

        } catch (err) {
            console.error('[ModuleCoverage] Init error:', err);
            Alert.alert('Error', 'Failed to load module data.');
            if (isMounted.current) setLoading(false);
        }
    };

    const handleToggle = async (subjectId, moduleNo, currentValue) => {
        const key = `${subjectId}_${moduleNo}`;
        setToggling(key);
        setSaveStatus('saving');

        try {
            await toggleModuleCompletion(mcParams.department, mcParams.year, mcParams.batch, mcParams.semester, subjectId, moduleNo, !currentValue, auth.currentUser?.uid);
            if (isMounted.current) {
                setSaveStatus('saved');
                if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
                saveTimerRef.current = setTimeout(() => {
                    if (isMounted.current) setSaveStatus('idle');
                }, 2000);
            }
        } catch (err) {
            Alert.alert('Error', 'Failed to update module status.');
            if (isMounted.current) setSaveStatus('idle');
        } finally {
            if (isMounted.current) setToggling(null);
        }
    };

    const getSubjectProgress = (subjectId) => {
        return progress[subjectId] || {};
    };

    const isSubjectInTimetable = (subjectId) => {
        return subjects.some(s => s.id === subjectId);
    };

    if (loading) {
        return (
            <SafeAreaView style={styles.container}>
                <View style={styles.center}>
                    <ActivityIndicator size="large" color="#8e44ad" />
                    <Text style={styles.loadingText}>Syncing with timetable...</Text>
                </View>
            </SafeAreaView>
        );
    }

    return (
        <SafeAreaView style={styles.container}>
            {/* Header */}
            <View style={styles.header}>
                <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backBtn}>
                    <Ionicons name="chevron-back" size={24} color="#fff" />
                </TouchableOpacity>
                <Text style={styles.headerTitle}>Module Coverage</Text>
                <View style={{ width: 32 }} />
            </View>

            {/* Sync Status Bar */}
            <View style={styles.syncBar}>
                <View style={styles.syncLeft}>
                    <Ionicons name="checkmark-circle" size={16} color="#27ae60" />
                    <Text style={styles.syncText}>
                        {syncedCount} subjects synced from timetable ✓
                    </Text>
                </View>
                <View style={styles.syncRight}>
                    {saveStatus === 'saving' && (
                        <View style={styles.saveIndicator}>
                            <ActivityIndicator size={10} color="#f39c12" />
                            <Text style={styles.saveText}>Saving...</Text>
                        </View>
                    )}
                    {saveStatus === 'saved' && (
                        <View style={styles.saveIndicator}>
                            <Ionicons name="cloud-done" size={14} color="#27ae60" />
                            <Text style={[styles.saveText, { color: '#27ae60' }]}>All data saved</Text>
                        </View>
                    )}
                    {saveStatus === 'idle' && lastSyncTime && (
                        <Text style={styles.syncTime}>
                            Last sync: {lastSyncTime.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </Text>
                    )}
                </View>
            </View>

            {/* Subject List */}
            <ScrollView contentContainerStyle={styles.scrollContent}>
                {subjects.length === 0 ? (
                    <View style={styles.emptyBox}>
                        <Ionicons name="calendar-outline" size={48} color="#bdc3c7" />
                        <Text style={styles.emptyText}>No subjects found in timetable.</Text>
                        <Text style={styles.emptySubText}>
                            Subjects will appear automatically once your timetable is set up.
                        </Text>
                    </View>
                ) : (
                    subjects.map(sub => {
                        const prog = getSubjectProgress(sub.id);
                        const completedCount = prog.completedCount || 0;
                        const pct = Math.round((completedCount / 5) * 100);

                        return (
                            <View key={sub.id} style={styles.subjectCard}>
                                {/* Subject Name + Progress Badge */}
                                <View style={styles.subjectHeader}>
                                    <View style={{ flex: 1 }}>
                                        <Text style={styles.subjectName}>
                                            {sub.subjectShortName || sub.subjectName || sub.id}
                                        </Text>
                                        {sub.subjectName && sub.subjectShortName ? (
                                            <Text style={styles.subjectFullName}>{sub.subjectName}</Text>
                                        ) : null}
                                    </View>
                                    <View style={[styles.pctBadge, pct === 100 && styles.pctBadgeComplete]}>
                                        <Text style={[styles.pctText, pct === 100 && styles.pctTextComplete]}>
                                            {completedCount}/5
                                        </Text>
                                    </View>
                                </View>

                                {/* Progress Bar */}
                                <View style={styles.progressBarBg}>
                                    <View style={[
                                        styles.progressBarFill,
                                        { width: `${pct}%` },
                                        pct === 100 && styles.progressBarComplete,
                                    ]} />
                                </View>

                                {/* Module Checkboxes */}
                                <View style={styles.modulesRow}>
                                    {[1, 2, 3, 4, 5].map(moduleNo => {
                                        const isChecked = prog[`module${moduleNo}`] === true;
                                        const toggleKey = `${sub.id}_${moduleNo}`;
                                        const isToggling = toggling === toggleKey;

                                        return (
                                            <TouchableOpacity
                                                key={moduleNo}
                                                style={[styles.moduleItem, isChecked && styles.moduleItemChecked]}
                                                onPress={() => handleToggle(sub.id, moduleNo, isChecked)}
                                                disabled={isToggling}
                                                activeOpacity={0.6}
                                            >
                                                <View style={[styles.checkbox, isChecked && styles.checkboxChecked]}>
                                                    {isToggling ? (
                                                        <ActivityIndicator size={12} color="#fff" />
                                                    ) : isChecked ? (
                                                        <Ionicons name="checkmark" size={14} color="#fff" />
                                                    ) : null}
                                                </View>
                                                <Text style={[styles.moduleLabel, isChecked && styles.moduleLabelChecked]}>
                                                    M{moduleNo}
                                                </Text>
                                            </TouchableOpacity>
                                        );
                                    })}
                                </View>
                            </View>
                        );
                    })
                )}
            </ScrollView>
        </SafeAreaView>
    );
};

const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: '#f4f0f7' },
    center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
    loadingText: { marginTop: 12, fontSize: 14, color: '#7f8c8d' },

    header: {
        backgroundColor: '#8e44ad',
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingVertical: 14,
        paddingHorizontal: 16,
        elevation: 4,
    },
    backBtn: { padding: 4 },
    headerTitle: { fontSize: 18, fontWeight: '700', color: '#fff' },

    syncBar: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        backgroundColor: '#fff',
        paddingHorizontal: 14,
        paddingVertical: 8,
        borderBottomWidth: 1,
        borderBottomColor: '#ede7f6',
    },
    syncLeft: { flexDirection: 'row', alignItems: 'center' },
    syncText: { fontSize: 12, color: '#27ae60', marginLeft: 6, fontWeight: '500' },
    syncRight: { flexDirection: 'row', alignItems: 'center' },
    saveIndicator: { flexDirection: 'row', alignItems: 'center' },
    saveText: { fontSize: 11, color: '#f39c12', marginLeft: 4, fontWeight: '500' },
    syncTime: { fontSize: 10, color: '#bdc3c7' },

    scrollContent: { padding: 16, paddingBottom: 40 },

    emptyBox: { alignItems: 'center', marginTop: 60 },
    emptyText: { fontSize: 16, color: '#7f8c8d', marginTop: 12, fontWeight: '600' },
    emptySubText: { fontSize: 13, color: '#bdc3c7', marginTop: 4, textAlign: 'center', paddingHorizontal: 20 },

    subjectCard: {
        backgroundColor: '#fff',
        borderRadius: 14,
        padding: 16,
        marginBottom: 14,
        elevation: 2,
        shadowColor: '#8e44ad',
        shadowOpacity: 0.08,
        shadowRadius: 6,
        shadowOffset: { width: 0, height: 2 },
    },
    subjectHeader: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        marginBottom: 10,
    },
    subjectName: { fontSize: 16, fontWeight: '700', color: '#2c3e50' },
    subjectFullName: { fontSize: 12, color: '#95a5a6', marginTop: 2 },

    pctBadge: {
        backgroundColor: '#f0e6f6',
        borderRadius: 12,
        paddingHorizontal: 10,
        paddingVertical: 4,
    },
    pctBadgeComplete: { backgroundColor: '#e8f8f0' },
    pctText: { fontSize: 13, fontWeight: '700', color: '#8e44ad' },
    pctTextComplete: { color: '#27ae60' },

    progressBarBg: {
        height: 6,
        backgroundColor: '#ede7f6',
        borderRadius: 3,
        marginBottom: 14,
        overflow: 'hidden',
    },
    progressBarFill: {
        height: 6,
        backgroundColor: '#8e44ad',
        borderRadius: 3,
    },
    progressBarComplete: { backgroundColor: '#27ae60' },

    modulesRow: {
        flexDirection: 'row',
        justifyContent: 'space-between',
    },
    moduleItem: {
        alignItems: 'center',
        paddingVertical: 8,
        paddingHorizontal: 6,
        borderRadius: 10,
        backgroundColor: '#faf7fc',
        flex: 1,
        marginHorizontal: 3,
    },
    moduleItemChecked: { backgroundColor: '#f0e6f6' },
    checkbox: {
        width: 24,
        height: 24,
        borderRadius: 6,
        borderWidth: 2,
        borderColor: '#d5c4df',
        justifyContent: 'center',
        alignItems: 'center',
        marginBottom: 4,
    },
    checkboxChecked: {
        backgroundColor: '#8e44ad',
        borderColor: '#8e44ad',
    },
    moduleLabel: { fontSize: 11, fontWeight: '600', color: '#95a5a6' },
    moduleLabelChecked: { color: '#8e44ad' },
});

export default ModuleCoverageScreen;
