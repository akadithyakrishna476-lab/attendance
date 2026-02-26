import { Ionicons } from "@expo/vector-icons";
import { Picker } from "@react-native-picker/picker";
import { useFocusEffect } from "@react-navigation/native";
import { useNavigation } from "expo-router";
import { onAuthStateChanged } from "firebase/auth";
import {
    collection,
    collectionGroup,
    deleteDoc,
    doc,
    getDoc,
    getDocs,
    limit,
    onSnapshot,
    query,
    setDoc,
    where,
} from "firebase/firestore";
import { useCallback, useEffect, useRef, useState } from "react";
import {
    ActivityIndicator,
    Alert,
    BackHandler,
    Dimensions,
    Modal,
    ScrollView,
    StyleSheet,
    Text,
    TextInput,
    TouchableOpacity,
    View,
    useWindowDimensions,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { auth, db } from "../firebase/firebaseConfig";
import { scheduleFacultyNotifications } from "../utils/facultyNotificationService";
import { setupNotificationHandler } from "../utils/notificationHelper";

// Setup notification handler
setupNotificationHandler();

// Hyper-defensive string protection
const safe = (val, fallback = "") => {
  if (val === undefined || val === null) return fallback;
  const s = String(val).trim();
  if (s === "undefined" || s === "null" || s === "") return fallback;
  return s;
};

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"];

// Period indices 0-7 (used for mapping to slot arrays)
const PERIOD_INDICES = [0, 1, 2, 3, 4, 5, 6, 7];

const YEAR_OPTIONS = ["Year 1", "Year 2", "Year 3", "Year 4"];

const { width: SCREEN_WIDTH } = Dimensions.get("window");

// Responsive Font Size Helper (Global for StyleSheet)
const getResponsiveFontSize = (size) => {
  const scale = SCREEN_WIDTH / 375; // based on standard mobile width
  return Math.round(size * scale);
};

/**
 * Robustly converts a time string (e.g., "9:30", "10:30", "1:30") into total minutes from midnight.
 * Handles both 12h and 24h formats reasonably for sorting and range checks.
 */
const parseTimeToMinutes = (timeStr) => {
  if (!timeStr) return 0;
  try {
    const cleanStr = timeStr.toString().trim().toUpperCase();
    const [time, modifier] = cleanStr.split(/\s+/);
    let [hours, minutes] = time.split(":").map(Number);

    if (isNaN(hours)) return 0;
    if (isNaN(minutes)) minutes = 0;

    // Simple 12h handling if AM/PM is explicitly present
    if (modifier === "PM" && hours < 12) hours += 12;
    if (modifier === "AM" && hours === 12) hours = 0;

    // Heuristic: If hours are small (1-7) and no modifier, assume PM (e.g. 1:30 -> 13:30)
    if (!modifier && hours >= 1 && hours <= 7) hours += 12;

    return hours * 60 + minutes;
  } catch (e) {
    return 0;
  }
};

// --- Year 1 Slots (Starts at 8:30) ---
const YEAR1_WEEKDAY_SLOTS = [
  { id: "08_30_09_30", label: "8:30-9:30", startTime: "8:30", endTime: "9:30" },
  {
    id: "09_30_10_30",
    label: "9:30-10:30",
    startTime: "9:30",
    endTime: "10:30",
  },
  {
    id: "10_30_11_30",
    label: "10:30-11:30",
    startTime: "10:30",
    endTime: "11:30",
  },
  {
    id: "11_30_12_30",
    label: "11:30-12:30",
    startTime: "11:30",
    endTime: "12:30",
  }, // Lunch Y1
  {
    id: "12_30_01_30",
    label: "12:30-1:30",
    startTime: "12:30",
    endTime: "1:30",
  },
  { id: "01_30_02_30", label: "1:30-2:30", startTime: "1:30", endTime: "2:30" },
  { id: "02_30_03_30", label: "2:30-3:30", startTime: "2:30", endTime: "3:30" },
  { id: "03_30_04_30", label: "3:30-4:30", startTime: "3:30", endTime: "4:30" },
];

const YEAR1_FRIDAY_SLOTS = [
  { id: "08_30_09_30", label: "8:30-9:30", startTime: "8:30", endTime: "9:30" },
  {
    id: "09_30_10_25",
    label: "9:30-10:25",
    startTime: "9:30",
    endTime: "10:25",
  },
  {
    id: "10_25_11_20",
    label: "10:25-11:20",
    startTime: "10:25",
    endTime: "11:20",
  },
  {
    id: "11_20_12_15",
    label: "11:20-12:15",
    startTime: "11:20",
    endTime: "12:15",
  },
  {
    id: "12_15_02_00",
    label: "12:15-2:00",
    startTime: "12:15",
    endTime: "2:00",
  }, // Lunch
  { id: "02_00_02_50", label: "2:00-2:50", startTime: "2:00", endTime: "2:50" },
  { id: "02_50_03_40", label: "2:50-3:40", startTime: "2:50", endTime: "3:40" },
  { id: "03_40_04_30", label: "3:40-4:30", startTime: "3:40", endTime: "4:30" },
];

// --- Year 2, 3, 4 Slots (Starts at 9:30) ---
const YEAR24_WEEKDAY_SLOTS = [
  {
    id: "09_30_10_30",
    label: "9:30-10:30",
    startTime: "9:30",
    endTime: "10:30",
  },
  {
    id: "10_30_11_30",
    label: "10:30-11:30",
    startTime: "10:30",
    endTime: "11:30",
  },
  {
    id: "11_30_12_30",
    label: "11:30-12:30",
    startTime: "11:30",
    endTime: "12:30",
  },
  {
    id: "12_30_01_30",
    label: "12:30-1:30",
    startTime: "12:30",
    endTime: "1:30",
  }, // Lunch Y2-4
  { id: "01_30_02_30", label: "1:30-2:30", startTime: "1:30", endTime: "2:30" },
  { id: "02_30_03_30", label: "2:30-3:30", startTime: "2:30", endTime: "3:30" },
  { id: "03_30_04_30", label: "3:30-4:30", startTime: "3:30", endTime: "4:30" },
];

const YEAR24_FRIDAY_SLOTS = [
  {
    id: "09_30_10_25",
    label: "9:30-10:25",
    startTime: "9:30",
    endTime: "10:25",
  },
  {
    id: "10_25_11_20",
    label: "10:25-11:20",
    startTime: "10:25",
    endTime: "11:20",
  },
  {
    id: "11_20_12_15",
    label: "11:20-12:15",
    startTime: "11:20",
    endTime: "12:15",
  },
  {
    id: "12_15_02_00",
    label: "12:15-2:00",
    startTime: "12:15",
    endTime: "2:00",
  }, // Lunch
  { id: "02_00_02_50", label: "2:00-2:50", startTime: "2:00", endTime: "2:50" },
  { id: "02_50_03_40", label: "2:50-3:40", startTime: "2:50", endTime: "3:40" },
  { id: "03_40_04_30", label: "3:40-4:30", startTime: "3:40", endTime: "4:30" },
];

const getTimeSlotsForDay = (day, year) => {
  const isYear1 = year === "Year 1";
  if (day === "Friday") {
    return isYear1 ? YEAR1_FRIDAY_SLOTS : YEAR24_FRIDAY_SLOTS;
  }
  return isYear1 ? YEAR1_WEEKDAY_SLOTS : YEAR24_WEEKDAY_SLOTS;
};

const IS_LUNCH_SLOT = (day, slotId, year) => {
  const isYear1 = year === "Year 1";
  if (day === "Friday") return slotId === "12_15_02_00";
  return isYear1 ? slotId === "11_30_12_30" : slotId === "12_30_01_30";
};

const TimetableScreen = () => {
  const navigation = useNavigation();
  const { width: screenWidth } = useWindowDimensions();

  // Responsive Grid Constants
  const DAY_COLUMN_WIDTH = screenWidth * 0.18; // 18% of screen for day names
  const MIN_SLOT_WIDTH = 100; // Minimum width for a time slot
  const GRID_PADDING = 16;
  const AVAILABLE_WIDTH = screenWidth - GRID_PADDING * 2 - DAY_COLUMN_WIDTH;

  // Calculate slot width based on available space and typical number of slots (7-8)
  const SLOT_WIDTH = Math.max(MIN_SLOT_WIDTH, AVAILABLE_WIDTH / 7);

  useFocusEffect(
    useCallback(() => {
      const onBackPress = () => {
        // Defensive: Check if a picker was just dismissed/interacted with
        // Native pickers on Android often trigger a back press event when dismissed
        // Avoid double tap or involuntary triggers
        // Increased to 2000ms to handle slower UI interactions on some devices
        const now = Date.now();
        if (now - lastPickerInteractionTime.current < 2000) {
          console.log(
            "[Timetable] Ignoring back press likely caused by Picker dismissal",
          );
          return true; // Consume event, don't close modal or navigate
        }

        // If any modals are open, close them first instead of navigating back
        if (
          showEditModal ||
          showStatusModal ||
          detailModalVisible ||
          showYearDropdown
        ) {
          setShowEditModal(false);
          setShowStatusModal(false);
          setDetailModalVisible(false);
          setShowYearDropdown(false);
          return true;
        }

        if (navigation.canGoBack()) {
          return false;
        }
        return false;
      };
      const subscription = BackHandler.addEventListener(
        "hardwareBackPress",
        onBackPress,
      );
      return () => subscription.remove();
    }, [
      navigation,
      showEditModal,
      showStatusModal,
      detailModalVisible,
      showYearDropdown,
    ]),
  );

  const [timetable, setTimetable] = useState({});
  const [showEditModal, setShowEditModal] = useState(false);
  const [selectedSlot, setSelectedSlot] = useState(null);
  const [editSubject, setEditSubject] = useState(null);
  const [editClass, setEditClass] = useState("Year 1");
  const [userRole, setUserRole] = useState(null);
  const [userClass, setUserClass] = useState(null);
  const [userDepartment, setUserDepartment] = useState(null);
  const [facultyName, setFacultyName] = useState("");
  const [facultyClasses, setFacultyClasses] = useState([]);
  const [loading, setLoading] = useState(true);
  const [availableSchemes, setAvailableSchemes] = useState([]);
  const [availableYearsForScheme, setAvailableYearsForScheme] = useState([]);
  const [availableSemesters, setAvailableSemesters] = useState([]);
  const [availableSubjects, setAvailableSubjects] = useState([]);

  const [availableDepartments, setAvailableDepartments] = useState([]);
  const [loadingDepts, setLoadingDepts] = useState(false);
  const [selectedDeptId, setSelectedDeptId] = useState(null);
  const [selectedSchemeId, setSelectedSchemeId] = useState(null);
  const [selectedYearId, setSelectedYearId] = useState(null);
  const [selectedSemId, setSelectedSemId] = useState(null);
  const [selectedSubjectObj, setSelectedSubjectObj] = useState(null);

  const [detailModalVisible, setDetailModalVisible] = useState(false);
  const [detailSubject, setDetailSubject] = useState(null);
  const [isMounted, setIsMounted] = useState(true);

  useEffect(() => {
    setIsMounted(true);
    return () => setIsMounted(false);
  }, []);

  const listenersRef = useRef([]);
  const isInternalChange = useRef(false);
  const lastPickerInteractionTime = useRef(0);
  const isPickerOpen = useRef(false);
  const schemesCacheRef = useRef(null); // Cache schemes after first load
  const deptsCacheRef = useRef({}); // Cache depts per schemeId

  const [startTime, setStartTime] = useState("");
  const [endTime, setEndTime] = useState("");
  const [editDepartment, setEditDepartment] = useState(null);
  const [deptFirestoreId, setDeptFirestoreId] = useState(null); // Firestore dept doc ID used in subjects path
  const [userCollegeId, setUserCollegeId] = useState(null);
  const [showYearDropdown, setShowYearDropdown] = useState(false);
  const [showStatusModal, setShowStatusModal] = useState(false);
  const [statusOptions] = useState(["Faculty Arrived", "Faculty Not Arrived"]);
  const [todayDateStr, setTodayDateStr] = useState("");
  const [currentTimeMinutes, setCurrentTimeMinutes] = useState(() => {
    const now = new Date();
    return now.getHours() * 60 + now.getMinutes();
  });
  const [currentDayName, setCurrentDayName] = useState(
    () =>
      [
        "Sunday",
        "Monday",
        "Tuesday",
        "Wednesday",
        "Thursday",
        "Friday",
        "Saturday",
      ][new Date().getDay()],
  );

  useEffect(() => {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, "0");
    const d = String(now.getDate()).padStart(2, "0");
    setTodayDateStr(`${y}-${m}-${d}`);
    setCurrentDayName(DAYS[now.getDay()]);

    // Keep clock updated for real-time badge visibility
    const timer = setInterval(() => {
      const d = new Date();
      setCurrentTimeMinutes(d.getHours() * 60 + d.getMinutes());
      setCurrentDayName(
        [
          "Sunday",
          "Monday",
          "Tuesday",
          "Wednesday",
          "Thursday",
          "Friday",
          "Saturday",
        ][d.getDay()],
      );
    }, 30000);

    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    // Robust Auth Listener
    const unsubscribeAuth = onAuthStateChanged(auth, (user) => {
      if (!isMounted) return;
      if (user) {
        // User logged in, load data
        loadUserRoleAndTimetable();
      } else {
        // User logged out, clear listeners
        setLoading(false);
        listenersRef.current.forEach((unsub) => unsub());
        listenersRef.current = [];
      }
    });

    return () => {
      unsubscribeAuth();
      if (listenersRef.current) {
        listenersRef.current.forEach((unsub) => unsub());
      }
    };
  }, []);

  useEffect(() => {
    console.log(
      `[Timetable] editClass changed to: "${editClass}", Type: ${typeof editClass}`,
    );
  }, [editClass]);

  const getDepartmentCode = (deptName, deptId) => {
    const sName = safe(deptName, null);
    const sId = safe(deptId, null);

    if (!sName) return sId || "GEN";
    const name = sName.toLowerCase();
    if (name.includes("computer science") || name.includes("cse")) return "CSE";
    if (name.includes("information technology") || name.includes("it"))
      return "IT";
    if (
      name.includes("electronics") ||
      name.includes("ece") ||
      name.includes("communication")
    )
      return "ECE";
    if (name.includes("electrical") || name.includes("eee")) return "EEE";
    if (name.includes("mechanical") || name.includes("mech")) return "MECH";
    if (name.includes("civil")) return "CIVIL";
    if (name.includes("artificial intelligence") || name.includes("ai"))
      return "AI/ML";
    if (name.includes("data science")) return "DS";
    return sId || sName.split(" ")[0].toUpperCase();
  };

  const normalizeYearName = (year) => {
    if (!year) return null;
    const s = String(year).trim();
    if (s === "undefined" || s === "null" || s === "") return null;

    const y = s.toLowerCase().replace(/_/g, " "); // year_1 -> year 1
    if (
      y === "year 1" ||
      y.includes("year 1") ||
      y === "1" ||
      y === "first year"
    )
      return "Year 1";
    if (
      y === "year 2" ||
      y.includes("year 2") ||
      y === "2" ||
      y === "second year"
    )
      return "Year 2";
    if (
      y === "year 3" ||
      y.includes("year 3") ||
      y === "3" ||
      y === "third year"
    )
      return "Year 3";
    if (
      y === "year 4" ||
      y.includes("year 4") ||
      y === "4" ||
      y === "fourth year"
    )
      return "Year 4";

    // Handle 'year1' (no space)
    if (y.includes("year1")) return "Year 1";
    if (y.includes("year2")) return "Year 2";
    if (y.includes("year3")) return "Year 3";
    if (y.includes("year4")) return "Year 4";

    return null; // Strict: Return null if no match found
  };

  // 1. SCHEME: Load once at mount using getDocs (no per-modal listener leak)
  useEffect(() => {
    const loadSchemes = async () => {
      // Use cache if already loaded
      if (schemesCacheRef.current) {
        setAvailableSchemes(schemesCacheRef.current);
        return;
      }
      try {
        const combinedIds = new Set();
        const [schemesSnap, subjectsSnap] = await Promise.all([
          getDocs(collection(db, "schemes")),
          getDocs(collection(db, "subjects")),
        ]);
        schemesSnap.docs.forEach((d) => {
          if (/^\d{4}$/.test(d.id)) combinedIds.add(d.id);
        });
        subjectsSnap.docs.forEach((d) => {
          if (/^\d{4}$/.test(d.id)) combinedIds.add(d.id);
        });

        const found = Array.from(combinedIds)
          .map((id) => ({ id }))
          .sort((a, b) => b.id.localeCompare(a.id));

        const result =
          found.length > 0 ? found : [{ id: "2019" }, { id: "2024" }];
        if (isMounted) {
          schemesCacheRef.current = result; // Cache for subsequent modal opens
          setAvailableSchemes(result);
        }
      } catch (err) {
        console.warn(
          "[Timetable] Failed to load schemes, using defaults:",
          err.message,
        );
        const fallback = [{ id: "2019" }, { id: "2024" }];
        if (isMounted) {
          schemesCacheRef.current = fallback;
          setAvailableSchemes(fallback);
        }
      }
    };

    // Load schemes at mount, not per modal open
    loadSchemes();
  }, []);

  // Clear modal picker selections when modal closes
  useEffect(() => {
    if (!showEditModal && !isInternalChange.current) {
      setSelectedSchemeId(null);
      setSelectedDeptId(null);
      setSelectedYearId(null);
      setSelectedSemId(null);
      setSelectedSubjectObj(null);
    }
  }, [showEditModal]);

  // 2. DEPARTMENTS: Fetch unique department IDs for selected scheme — OPTIMIZED
  useEffect(() => {
    if (!isInternalChange.current) {
      setSelectedDeptId(null);
      setAvailableDepartments([]);
    }

    if (!selectedSchemeId || !userCollegeId) {
      setAvailableDepartments([]);
      setLoadingDepts(false);
      return;
    }

    // Use per-scheme dept cache to avoid re-fetching
    const cacheKey = `${selectedSchemeId}_${userCollegeId}`;
    if (deptsCacheRef.current[cacheKey]) {
      if (isMounted) {
        setAvailableDepartments(deptsCacheRef.current[cacheKey]);
        setLoadingDepts(false);
      }
      return;
    }

    console.log(
      `[Timetable] Fetching departments for scheme: ${selectedSchemeId}`,
    );
    if (isMounted) setLoadingDepts(true);

    const fetchDepts = async () => {
      try {
        // Step A: Fetch all departments in this college for name mapping
        const collDeptsRef = collection(
          db,
          "colleges",
          userCollegeId,
          "departments",
        );
        const collSnap = await getDocs(collDeptsRef);
        const deptMap = {};
        collSnap.forEach((d) => {
          const data = d.data();
          deptMap[d.id] =
            data.departmentName || data.name || data.shortName || d.id;
        });

        // Step B: OPTIMIZED — fetch directly from subjects/{schemeId} sub-docs instead
        // of 8 parallel collectionGroup scans across the entire database
        let deptIds = new Set();
        try {
          const schemeDocRef = collection(db, "subjects", selectedSchemeId);
          const schemeSnap = await getDocs(schemeDocRef);
          schemeSnap.docs.forEach((d) => {
            // Each document under subjects/{schemeId} is a dept ID
            if (d.id && d.id !== "metadata") deptIds.add(d.id);
          });
        } catch (directErr) {
          console.warn(
            "[Timetable] Direct dept fetch failed, trying college depts:",
            directErr.message,
          );
        }

        // Fallback: if no depts found via direct path, use college dept list
        if (deptIds.size === 0 && collSnap.docs.length > 0) {
          collSnap.docs.forEach((d) => deptIds.add(d.id));
        }

        const found = Array.from(deptIds)
          .map((id) => ({
            id,
            name: deptMap[id] || id,
          }))
          .sort((a, b) => a.name.localeCompare(b.name));

        console.log(
          `[Timetable] Discovered ${found.length} departments for scheme ${selectedSchemeId}`,
        );
        if (isMounted) {
          deptsCacheRef.current[cacheKey] = found; // Cache result
          setAvailableDepartments(found);
        }
      } catch (err) {
        console.warn("[Timetable] Error fetching departments:", err);
        // Fallback: show all college departments
        try {
          const collDeptsRef = collection(
            db,
            "colleges",
            userCollegeId,
            "departments",
          );
          const snap = await getDocs(collDeptsRef);
          const fallback = snap.docs.map((d) => ({
            id: d.id,
            name: d.data().departmentName || d.data().name || d.id,
          }));
          if (isMounted) setAvailableDepartments(fallback);
        } catch (_) {
          if (isMounted) setAvailableDepartments([]);
        }
      } finally {
        if (isMounted) setLoadingDepts(false);
      }
    };

    fetchDepts();
  }, [selectedSchemeId, userCollegeId]);

  // 3. YEARS: Static list (1-4)
  useEffect(() => {
    if (!isInternalChange.current) {
      setSelectedYearId(null);
      setAvailableYearsForScheme([]);
    }

    if (!selectedSchemeId || !selectedDeptId) return;

    if (isMounted) {
      setAvailableYearsForScheme([
        { id: "year_1", label: "Year 1" },
        { id: "year_2", label: "Year 2" },
        { id: "year_3", label: "Year 3" },
        { id: "year_4", label: "Year 4" },
      ]);
    }
  }, [selectedSchemeId, selectedDeptId]);

  // 4. SEMESTERS: Statically determined from YearId (e.g. year_1 -> sem_1, sem_2)
  // subjects/{schemeId}/{deptId}/{yearId}/{semId} is the path, but {semId} is a subcollection.
  useEffect(() => {
    if (!isInternalChange.current) {
      setSelectedSemId(null);
      setAvailableSemesters([]);
    }

    if (!selectedSchemeId || !selectedDeptId || !selectedYearId) return;

    console.log(`[Timetable] Setting static semesters for: ${selectedYearId}`);
    const yearNum = parseInt(selectedYearId.replace("year_", ""));
    const mapping = {
      1: [
        { id: "sem_1", label: "Semester 1" },
        { id: "sem_2", label: "Semester 2" },
      ],
      2: [
        { id: "sem_3", label: "Semester 3" },
        { id: "sem_4", label: "Semester 4" },
      ],
      3: [
        { id: "sem_5", label: "Semester 5" },
        { id: "sem_6", label: "Semester 6" },
      ],
      4: [
        { id: "sem_7", label: "Semester 7" },
        { id: "sem_8", label: "Semester 8" },
      ],
    };
    const found = mapping[yearNum] || [];
    if (isMounted) setAvailableSemesters(found);
  }, [selectedSchemeId, selectedDeptId, selectedYearId]);

  // 5. SUBJECTS: Fetch from subjects/{schemeId}/{deptId}/{yearId}/{semId}
  useEffect(() => {
    if (!isInternalChange.current) {
      setSelectedSubjectObj(null);
      setAvailableSubjects([]);
    }

    if (
      !selectedSchemeId ||
      !selectedDeptId ||
      !selectedYearId ||
      !selectedSemId
    )
      return;

    const path = `subjects/${selectedSchemeId}/${selectedDeptId}/${selectedYearId}/${selectedSemId}`;
    console.log(`[Timetable] Subscribing to subjects at: ${path}`);

    const unsubscribe = onSnapshot(
      collection(
        db,
        "subjects",
        selectedSchemeId,
        selectedDeptId,
        selectedYearId,
        selectedSemId,
      ),
      (snapshot) => {
        try {
          if (!snapshot) return;
          const list = snapshot.docs.map((doc) => ({
            id: doc.id,
            ...doc.data(),
          }));
          if (isMounted) {
            setAvailableSubjects(list || []);
            console.log(
              `[Timetable] Loaded ${list.length} subjects from ${path}`,
            );
          }
        } catch (err) {
          console.warn("[Timetable] subjects snapshot error:", err);
        }
      },
      (err) => {
        console.warn(`[Timetable] subjects err at ${path}:`, err);
        setAvailableSubjects([]);
      },
    );
    return () => unsubscribe();
  }, [selectedSchemeId, selectedDeptId, selectedYearId, selectedSemId]);

  // No-op - moved logic into individual effects to prevent race conditions
  useEffect(() => {}, [selectedSchemeId, selectedYearId, selectedSemId]);

  // ============================================
  // AsyncStorage Helper Functions (DEPRECATED)
  // ============================================
  // NOTE: These functions are no longer used. Rep entries are now stored in Firestore.
  // Keeping them for backward compatibility and potential cleanup migration.
  // TODO: Remove after confirming no AsyncStorage data needs to be migrated
  // ============================================

  // ============================================
  // Daily Status Cleanup Function
  // ============================================
  // Automatically clears Rep-entered faculty status from previous days
  // This ensures that Busy/Free status doesn't persist beyond the day
  const cleanupOldStatuses = async (department, years, todayDate) => {
    try {
      console.log(
        `[Cleanup] Starting daily status cleanup for ${department}, Date: ${todayDate}`,
      );

      let cleanupCount = 0;

      for (const year of years) {
        for (const day of DAYS) {
          try {
            const slotsRef = collection(
              db,
              "timetable",
              department,
              year,
              day,
              "slots",
            );
            const snapshot = await getDocs(slotsRef);

            for (const docSnap of snapshot.docs) {
              const data = docSnap.data();

              // Check if this slot has status data from a previous day
              if (data.statusDate && data.statusDate !== todayDate) {
                console.log(
                  `[Cleanup] Clearing old status from ${year}/${day}/${docSnap.id} (Date: ${data.statusDate})`,
                );

                // Clear only the status fields, keep the timetable entry intact
                const slotDocRef = doc(
                  db,
                  "timetable",
                  department,
                  year,
                  day,
                  "slots",
                  docSnap.id,
                );
                await setDoc(
                  slotDocRef,
                  {
                    facultyArrivalStatus: null,
                    classStatus: null,
                    statusDate: null,
                    statusMarkedAt: null,
                    statusMarkedBy: null,
                    date: null,
                  },
                  { merge: true },
                );

                cleanupCount++;
              }
            }
          } catch (dayError) {
            // Silent fail for individual days (might not exist)
            console.log(
              `[Cleanup] Skipping ${year}/${day} - ${dayError.message}`,
            );
          }
        }
      }

      if (cleanupCount > 0) {
        console.log(
          `[Cleanup] ✅ Cleaned up ${cleanupCount} old status entries`,
        );
      } else {
        console.log(`[Cleanup] ✅ No old statuses found - all clean!`);
      }
    } catch (error) {
      console.error("[Cleanup] ❌ Error during status cleanup:", error);
      // Don't throw - cleanup failure shouldn't block app loading
    }
  };

  const loadUserRoleAndTimetable = async () => {
    try {
      setLoading(true);
      const currentUser = auth.currentUser;
      if (!currentUser) {
        if (isMounted) {
          Alert.alert("Error", "Please login to view timetable");
          setLoading(false);
        }
        return;
      }

      const userDoc = await getDoc(doc(db, "users", currentUser.uid));
      if (userDoc.exists()) {
        const userData = userDoc.data();

        // Support both 'class_representative' (legacy/standard) and 'cr' (shorthand)
        const isRep =
          userData.role === "class_representative" || userData.role === "cr";
        let role = isRep ? "cr" : "faculty";
        let year = normalizeYearName(userData.year);
        let name = safe(userData.name, "");
        let collegeId = safe(userData.collegeId, null);
        let yearFromDb = safe(userData.year, null);
        let deptFromDb = safe(
          userData.departmentName || userData.department,
          "GEN",
        );
        let deptIdFromDb = safe(
          userData.departmentCode || userData.departmentId,
          "GEN",
        );

        // ID Discovery logic (Self-Healing)
        const discoverIds = async (rawCollegeId, rawDeptName, rawDeptId) => {
          try {
            console.log(
              `[Timetable] Discovery starting for College: ${rawCollegeId}, Dept: ${rawDeptName}/${rawDeptId}`,
            );

            // Step 1: Resolve College Doc ID
            let resolvedCollegeDocId = rawCollegeId;
            const collegesRef = collection(db, "colleges");
            const colSnap = await getDocs(collegesRef);
            if (colSnap.docs.length > 0) {
              const matches = colSnap.docs.filter((d) => {
                const dData = d.data();
                const dCode = (dData.collegeId || dData.code || "")
                  .trim()
                  .toUpperCase();
                const dName = (dData.name || dData.collegeName || "")
                  .trim()
                  .toUpperCase();
                const t = (rawCollegeId || "").trim().toUpperCase();
                return (
                  d.id === t ||
                  dCode === t ||
                  dName === t ||
                  t.includes(dName) ||
                  dName.includes(t)
                );
              });

              if (matches.length > 0) {
                // If multiple matches (like duplicates), pick one that has departments subcollection actually populated
                // Since we can't easily check count, we'll try to find one with a name match or just pick the best candidate
                let bestMatch = matches[0];
                for (const m of matches) {
                  try {
                    const dSnap = await getDocs(
                      query(
                        collection(db, "colleges", m.id, "departments"),
                        limit(1),
                      ),
                    );
                    if (!dSnap.empty) {
                      bestMatch = m;
                      break;
                    }
                  } catch (limitErr) {
                    console.warn(
                      "[Timetable] getDocs with limit failed:",
                      limitErr.message,
                    );
                  }
                }
                resolvedCollegeDocId = bestMatch.id;
                console.log(
                  `[Timetable] Resolved College Doc ID: ${resolvedCollegeDocId}`,
                );
                if (isMounted) setUserCollegeId(resolvedCollegeDocId);
              }
            }

            // Step 2: Proactive Discovery (Probing)
            const candidates = new Set();
            if (rawDeptId) candidates.add(rawDeptId);
            if (rawDeptName) candidates.add(rawDeptName);
            if (rawDeptName) {
              // Add abbreviations (e.g., "Information Technology" -> "IT")
              const words = rawDeptName.split(/\s+/);
              if (words.length > 1) {
                candidates.add(
                  words
                    .map((w) => w[0])
                    .join("")
                    .toUpperCase(),
                );
              }
            }

            // Common codes fallback
            [
              "IT",
              "CSE",
              "ECE",
              "EEE",
              "MECH",
              "CIVIL",
              "AI",
              "DS",
              "AIML",
              "BSH",
              "GEN",
            ].forEach((c) => candidates.add(c));

            // Fetch names/IDs from the college's departments subcollection
            if (resolvedCollegeDocId) {
              try {
                const deptsRef = collection(
                  db,
                  "colleges",
                  resolvedCollegeDocId,
                  "departments",
                );
                const deptsSnap = await getDocs(deptsRef);
                deptsSnap.forEach((d) => {
                  candidates.add(d.id);
                  const dName = d.data().name || d.data().departmentName;
                  if (dName) {
                    candidates.add(dName);
                    candidates.add(dName.toUpperCase());
                    // Try code if available in data
                    if (d.data().code) candidates.add(d.data().code);
                    if (d.data().departmentCode)
                      candidates.add(d.data().departmentCode);
                  }
                });
              } catch (e) {
                console.warn(
                  "[Timetable] Failed to list departments for discovery:",
                  e.message,
                );
              }
            }

            const candidatesList = Array.from(candidates).filter(Boolean);
            console.log(
              `[Timetable] Probing ${candidatesList.length} candidates for subjects path:`,
              candidatesList,
            );

            // Probe root subjects collection for the first working ID
            const schemesToProbe = Array.from(
              availableSchemes.map((s) => s.id),
            );
            if (schemesToProbe.length === 0)
              schemesToProbe.push("2019", "2024"); // Fallback probe

            for (const c of candidatesList) {
              for (const s of schemesToProbe) {
                try {
                  const testRef = collection(db, "subjects", s, c);
                  const testSnap = await getDocs(
                    query(testRef, limit(10)),
                  ).catch(() => ({ docs: [], empty: true }));

                  // HIGHER CONFIDENCE: Does it have Year docs?
                  const hasYears = testSnap.docs.some((d) =>
                    d.id.startsWith("year_"),
                  );

                  // MEDIUM CONFIDENCE: Does the collection exist at all in subjects hierarchy? (Supports Phantoms)
                  if (hasYears || !testSnap.empty) {
                    console.log(
                      `[Timetable] ??? DISCOVERED IDENTIFIER: "${c}" (HasYears: ${hasYears})`,
                    );

                    // SANITIZE: Take only the last segment if it's a path (e.g., "dept/IT" -> "IT")
                    const sanitized = c.includes("/") ? c.split("/").pop() : c;
                    if (isMounted) setDeptFirestoreId(sanitized);
                    return sanitized;
                  }
                } catch (e) {
                  // Ignore permission errors
                }
              }
            }

            // Fallback: If no probe succeeded, use the most specific data we have
            const rawFallback = rawDeptId || rawDeptName || "GEN";
            const fallback = rawFallback.includes("/")
              ? rawFallback.split("/").pop()
              : rawFallback;
            console.warn(
              `[Timetable] Probing failed to find data, falling back to: ${fallback}`,
            );
            setDeptFirestoreId(fallback);
            return fallback;
          } catch (err) {
            console.warn("[Timetable] Critical Discovery failure:", err);
          }
          return rawDeptId;
        };

        if (role === "faculty") {
          const facultyDoc = await getDoc(doc(db, "faculty", currentUser.uid));
          if (facultyDoc.exists()) {
            const fData = facultyDoc.data();
            deptFromDb = fData.departmentName || fData.department || deptFromDb;
            deptIdFromDb =
              fData.departmentCode || fData.departmentId || deptIdFromDb;
            name = safe(fData.name, name);
            collegeId = safe(fData.collegeId, collegeId);

            await discoverIds(collegeId, deptFromDb, deptIdFromDb);
          }
        } else if (role === "cr") {
          // For CRs, fetch from the classrepresentative collection for accurate assignment data
          const years = ["year_1", "year_2", "year_3", "year_4"];
          let foundAssignment = false;

          // Potential Department Codes to check
          const deptCodes = new Set();
          if (userData.departmentId) deptCodes.add(userData.departmentId);
          if (userData.departmentCode) deptCodes.add(userData.departmentCode);
          // Add common codes as fallback
          [
            "IT",
            "CSE",
            "ECE",
            "EEE",
            "MECH",
            "CIVIL",
            "AI",
            "DS",
            "AIML",
          ].forEach((d) => deptCodes.add(d));

          for (const yearPath of years) {
            for (const code of deptCodes) {
              try {
                // path: classrepresentative/{year}/department_{code}
                const subColName = `department_${code}`;
                const q = query(
                  collection(db, "classrepresentative", yearPath, subColName),
                  where("email", "==", currentUser.email),
                );
                const querySnapshot = await getDocs(q);

                if (!querySnapshot.empty) {
                  const crData = querySnapshot.docs[0].data();

                  // Found the CR assignment!
                  const yearNum = parseInt(yearPath.replace("year_", ""), 10);
                  yearFromDb = `Year ${yearNum}`;

                  deptFromDb = crData.departmentName || code;
                  deptIdFromDb = code;
                  collegeId = safe(crData.collegeId, collegeId);

                  await discoverIds(collegeId, deptFromDb, deptIdFromDb);

                  name = safe(crData.name || crData.studentName, name);
                  console.log(
                    `[Timetable] ? Found CR assignment in ${yearPath}/${subColName}`,
                  );
                  foundAssignment = true;
                  break;
                }
              } catch (err) {
                // Ignore errors for non-existent collections
              }
            }
            if (foundAssignment) break;
          }

          if (!foundAssignment) {
            console.warn(
              "[Timetable] No CR assignment found in classrepresentative collection, using users data",
            );
          }
        }

        const finalDeptCode = getDepartmentCode(deptFromDb, deptIdFromDb);
        const finalYear = normalizeYearName(yearFromDb);

        if (isMounted) {
          setUserRole(role);
          setUserDepartment(finalDeptCode);
          setUserClass(finalYear);
          setFacultyName(name);

          // Only set userCollegeId if it wasn't already set by discoverIds (to avoid overwriting resolved doc ID with raw value)
          if (collegeId && !userCollegeId) {
            setUserCollegeId(collegeId);
          }
        }

        if (role === "faculty") {
          if (isMounted) setFacultyClasses(YEAR_OPTIONS);
          loadFullTimetable(
            finalDeptCode,
            YEAR_OPTIONS,
            "faculty",
            currentUser.uid,
            collegeId,
          );
        } else {
          // STRICT: For CR, if year is missing, we must NOT default to Year 1 silently.
          // However, for the grid to load anything, we need a value.
          const normYear = finalYear || "Year 1";
          if (!finalYear) {
            console.error(
              "[Timetable] CR year could not be normalized:",
              yearFromDb,
            );
          }
          if (isMounted) setUserClass(normYear);
          // FORCE locked view for CR
          loadFullTimetable(
            finalDeptCode,
            [normYear],
            "cr",
            currentUser.uid,
            collegeId,
          );
        }
        if (isMounted) setLoading(false);
        return;
      }
      if (isMounted) setLoading(false);
    } catch (error) {
      console.error("Error loading user role:", error);
      if (isMounted) {
        Alert.alert("Error", "Failed to load timetable settings");
        setLoading(false);
      }
    }
  };

  // scheduleNotifications is now handled centrally by facultyNotificationService

  const loadFullTimetable = (department, years, role, uid, collegeId) => {
    try {
      listenersRef.current.forEach((unsub) => unsub());
      listenersRef.current = [];

      // Run daily cleanup to remove old status entries
      if (todayDateStr && department && years && years.length > 0) {
        cleanupOldStatuses(department, years, todayDateStr);
      }

      if (role === "faculty") {
        const slotsGroupRef = collectionGroup(db, "slots");

        // Final combined results map
        const resultsRef = { own: {} };

        const updateState = () => {
          if (isMounted) setTimetable({ ...resultsRef.own });
        };

        // LISTENER 1: Authoritative - Everything I created (any college/dept)
        // Works even if collegeId/role is missing in old data
        // NOTE: Rep placeholders are NOT shown in Faculty timetable view
        // but they ARE available in Class Status screen
        const ownQuery = query(slotsGroupRef, where("facultyId", "==", uid));
        const unsubOwn = onSnapshot(ownQuery, (snapshot) => {
          if (!isMounted) return;
          const combined = {};
          snapshot.docs.forEach((doc) => {
            const data = doc.data();
            const slotId = doc.id;
            const pathParts = doc.ref.path.split("/");
            const d = data.day || pathParts[3];
            combined[`${d}-${slotId}`] = {
              ...data,
              day: d,
              slotId,
              year: data.year || pathParts[2],
              department: data.department || pathParts[1],
            };
          });
          resultsRef.own = combined;
          updateState();
        });

        listenersRef.current.push(unsubOwn);
      } else {
        // --- REPRESENTATIVE VIEW: UNIFIED COLLECTION GROUP ---
        console.log(
          `[Timetable] Setting up unified CR listener for ${department}, Years: ${years}`,
        );
        const slotsGroupRef = collectionGroup(db, "slots");

        // Single query for all years this CR handles in this department
        const q = query(
          slotsGroupRef,
          where("department", "==", department),
          where("year", "in", years),
        );

        const unsubGlobal = onSnapshot(
          q,
          (snapshot) => {
            if (!isMounted) return;
            const merged = {};
            snapshot.docs.forEach((doc) => {
              const data = doc.data();
              const slotId = doc.id;
              const pathParts = doc.ref.path.split("/");
              const d = data.day || pathParts[3];
              const y = data.year || pathParts[2];

              merged[`${d}-${slotId}`] = {
                ...data,
                day: d,
                slotId,
                year: y,
                department: department,
              };
            });
            console.log(
              `[Timetable] 📊 CR State Updated - Found ${snapshot.docs.length} slots`,
            );
            setTimetable(merged);
          },
          (err) => {
            console.error("[Timetable] CR Listener Error:", err);
          },
        );

        listenersRef.current.push(unsubGlobal);
      }
    } catch (error) {
      console.error("? Error setting up timetable listeners:", error);
    }
  };

  const isSlotValidForYear = (day, slotId, year) => {
    const slots = getTimeSlotsForDay(day, year);
    return slots.some((s) => s.id === slotId);
  };

  const handleEditSlot = (slot) => {
    // Populate state for editing
    const entry = timetable[slot.key];
    if (!entry) return;

    isInternalChange.current = true;

    // Use current settings
    setSelectedSlot(slot);
    setEditSubject(entry.subjectName || "");
    setEditClass(entry.year || "Year 1");
    setEditDepartment(entry.department || userDepartment);

    // Set Status (for toggle UI in Edit Modal)
    setEditStatus(
      entry.facultyArrivalStatus === "ARRIVED" ||
        entry.facultyArrivalStatus === "NOT_ARRIVED"
        ? entry.facultyArrivalStatus
        : null,
    );

    // Initialize hierarchical selection if data exists
    if (entry.schemeId) {
      setSelectedSchemeId(entry.schemeId);
      setSelectedDeptId(entry.departmentId || null);
      setEditDepartment(entry.department || null);
      setSelectedYearId(entry.schemeYearId);
      setSelectedSemId(entry.semesterId);
      setSelectedSubjectObj({
        id: entry.subjectId,
        fullName: entry.subjectFullName,
        shortName: entry.subjectShortName,
        code: entry.subjectCode,
      });
    }

    setStartTime(timeSlot.startTime);
    setEndTime(timeSlot.endTime);
    setShowEditModal(true);

    // Keep internalChange true long enough for re-renders to settle
    setTimeout(() => {
      if (isMounted) isInternalChange.current = false;
    }, 500);
  };

  const [editStatus, setEditStatus] = useState(null); // New State for Status Toggle in Edit Modal

  const handleSlotPress = (day, timeSlot) => {
    const slotId = timeSlot.id;
    const key = `${day}-${slotId}`;
    const entry = timetable[key];

    // Reset subject selection state BEFORE opening modal
    console.log(
      `[Timetable] handleSlotPress triggered for ${day} - ${slotId}. UserRole: ${userRole}`,
    );
    isInternalChange.current = true;

    // Clear all hierarchical states first to prevent ghost data
    setSelectedSchemeId(null);
    setSelectedDeptId(null);
    setSelectedYearId(null);
    setSelectedSemId(null);
    setSelectedSubjectObj(null);
    setEditStatus(null);
    setEditSubject("");

    if (userRole === "cr") {
      if (entry && (entry.isRepPlaceholder || entry.createdByRole === "rep")) {
        handleEditSlot({ day, timeSlot, key });
        return;
      }
      if (entry && entry.createdByRole === "faculty") {
        setSelectedSlot({ day, timeSlot, entry, key });
        setShowStatusModal(true);
        isInternalChange.current = false; // Reset if not showing edit modal
        return;
      }

      const year = userClass || "Year 1";
      setEditClass(year);
      setEditDepartment(userDepartment || "GEN");

      setSelectedSlot({ day, timeSlot, key });
      setStartTime(timeSlot.startTime);
      setEndTime(timeSlot.endTime);
      setShowEditModal(true);

      setTimeout(() => {
        if (isMounted) isInternalChange.current = false;
      }, 500);
      return;
    }

    // FACULTY LOGIC
    if (entry) {
      setDetailSubject(entry);
      setDetailModalVisible(true);
      isInternalChange.current = false; // Reset if not showing edit modal
      return;
    }

    setSelectedSlot({ day, timeSlot, entry, key });
    setEditClass("Year 1");
    setStartTime(timeSlot.startTime);
    setEndTime(timeSlot.endTime);
    setShowEditModal(true);

    setTimeout(() => {
      if (isMounted) isInternalChange.current = false;
    }, 500);
  };

  const handleSaveSlot = async (forceOverwrite = false) => {
    if (!selectedSchemeId) {
      Alert.alert("Validation Error", "Please select a Scheme");
      return;
    }
    if (!selectedYearId) {
      Alert.alert("Validation Error", "Please select a Year");
      return;
    }
    if (!selectedSemId) {
      Alert.alert("Validation Error", "Please select a Semester");
      return;
    }
    if (!selectedSubjectObj) {
      Alert.alert(
        "Validation Error",
        "Please select a Subject from the dropdown",
      );
      return;
    }
    if (!selectedDeptId) {
      Alert.alert("Validation Error", "Please select a Department Context");
      return;
    }
    if (!editClass) {
      Alert.alert(
        "Validation Error",
        "Class context is missing. Please re-select the Year.",
      );
      return;
    }

    try {
      setLoading(true);
      const slotId = selectedSlot.timeSlot.id; // snake_case like '08_30_09_30'
      const day = selectedSlot.day;
      const year = normalizeYearName(editClass);

      // Use helper to get a short code for the timetable path
      const targetDept = getDepartmentCode(editDepartment, selectedDeptId);

      // --- Year-Specific System Rules ---

      // 1. Check if the slot even exists for this year (e.g. 8:30 doesn't exist for Y2-4)
      if (!isSlotValidForYear(day, slotId, year)) {
        if (isMounted) setLoading(false);
        Alert.alert("Invalid Time", `${year} classes only start from 9:30 AM.`);
        return;
      }

      // 2. Lunch Break Check (ONLY for non-faculty)
      if (userRole !== "faculty" && IS_LUNCH_SLOT(day, slotId, year)) {
        if (isMounted) setLoading(false);
        Alert.alert(
          "System Rule",
          `This time slot is reserved for ${year} Lunch Break and cannot be edited.`,
        );
        return;
      }

      // --- PREPARE DATA ---
      let arrivalStatus = null;
      let computedClassStatus = null;
      let statusDate = null;
      let statusMarkedAt = null;
      let statusMarkedBy = null;

      if (editStatus) {
        // If a status is selected in the Edit Modal
        // --- Hour-Based Restriction for CR ---
        if (userRole === "cr") {
          const now = new Date();
          const currentMinutes = now.getHours() * 60 + now.getMinutes();
          const slotStartMinutes = parseTimeToMinutes(
            selectedSlot.timeSlot.startTime,
          );
          const slotEndMinutes = parseTimeToMinutes(
            selectedSlot.timeSlot.endTime,
          );

          if (
            currentMinutes < slotStartMinutes ||
            currentMinutes > slotEndMinutes
          ) {
            if (isMounted) setLoading(false);
            Alert.alert(
              "Access Denied",
              "You can mark status only during the scheduled class time.",
            );
            return;
          }
        }

        statusDate = todayDateStr;
        statusMarkedAt = new Date().toISOString();
        statusMarkedBy = auth.currentUser?.uid || null;

        if (editStatus === "ARRIVED") {
          arrivalStatus = "ARRIVED";
          computedClassStatus = "BUSY";
        } else if (editStatus === "NOT_ARRIVED") {
          arrivalStatus = "NOT_ARRIVED";
          computedClassStatus = "FREE";
        }
      }

      // --- PREPARE SLOT DATA ---
      const normalizedYear = selectedYearId; // year_1
      const normalizedSem = selectedSemId; // sem_1

      const slotData = {
        id: slotId,
        subjectFullName:
          selectedSubjectObj.fullName || selectedSubjectObj.name || "",
        subjectName:
          selectedSubjectObj.fullName || selectedSubjectObj.name || "", // For rendering compatibility
        subjectShortName: selectedSubjectObj.shortName || "",
        subjectCode:
          selectedSubjectObj.code || selectedSubjectObj.subjectCode || "",
        subjectId: selectedSubjectObj.id,
        schemeId: selectedSchemeId,
        departmentId: selectedDeptId,
        schemeYearId: selectedYearId,
        semesterId: selectedSemId,
        year: year, // Standardized "Year N"
        department: targetDept, // Standardized Short Code (IT, CSE, etc.) for query matching
        departmentDisplayName: editDepartment, // Full name for UI display
        day: day,
        slotId: slotId,
        timeSlot: selectedSlot.timeSlot.label,
        startTime: selectedSlot.timeSlot.startTime,
        endTime: selectedSlot.timeSlot.endTime,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        facultyArrivalStatus: arrivalStatus,
        classStatus: computedClassStatus,
        statusDate: statusDate,
        statusMarkedBy: statusMarkedBy,
        statusMarkedAt: statusMarkedAt,
        createdByRole: userRole,
        facultyId: auth.currentUser?.uid || null,
        facultyName: facultyName || "",
        collegeId: userCollegeId || null,
      };

      // === SAVE TO FIRESTORE (Both Faculty and Rep) ===
      // Ensure parent department document exists (MANDATORY for list visibility)
      const deptDocRef = doc(db, "timetable", targetDept);
      await setDoc(
        deptDocRef,
        { name: targetDept, lastUpdated: new Date().toISOString() },
        { merge: true },
      );

      // MANDATORY Path: timetable/{dept}/{year}/{day}/slots/{slotId}
      const docRef = doc(
        db,
        "timetable",
        targetDept,
        year,
        day,
        "slots",
        slotId,
      );

      const existingDoc = await getDoc(docRef);
      const existingData = existingDoc.exists() ? existingDoc.data() : null;

      // --- CONFLICT CHECK (Faculty Only) ---
      if (userRole === "faculty" && existingData) {
        // Condition: Entry exists, created by a faculty, and NOT by the current user
        if (
          existingData.createdByRole === "faculty" &&
          existingData.facultyId !== auth.currentUser?.uid
        ) {
          if (isMounted) setLoading(false);
          Alert.alert(
            "Slot Conflict",
            `This slot is already assigned to ${existingData.facultyName || "another faculty"} for ${existingData.subjectName || "a subject"}.`,
          );
          return; // Stop execution, validation failed
        }
      }

      // Build the slot data based on role
      const firestoreSlotData = {
        ...slotData,
        createdByRole: userRole === "cr" ? "rep" : "faculty",
        isPrimary: userRole === "faculty", // Only Faculty entries are marked as primary
        collegeId: userCollegeId,
        createdAt: existingData?.createdAt || new Date().toISOString(),
        lastUpdatedAt: new Date().toISOString(),
        // Faculty-specific fields (only add if Faculty)
        ...(userRole === "faculty" && {
          facultyId: auth.currentUser?.uid || null,
          facultyName: facultyName || "Faculty",
        }),
        // Rep-specific marker
        ...(userRole === "cr" && {
          isRepPlaceholder: true,
          createdByRepId: auth.currentUser?.uid || null,
        }),
      };

      // Save to GLOBAL path for EVERYONE to see
      await setDoc(docRef, firestoreSlotData);

      if (isMounted) {
        setShowEditModal(false);
        setLoading(false);
        Alert.alert(
          "Success",
          userRole === "cr"
            ? "Class added."
            : "Timetable updated successfully.",
        );
      }

      // Sync local state temporarily if needed, though onSnapshot will catch it
      if (userRole === "faculty") {
        const updatedTimetable = {
          ...timetable,
          [selectedSlot.key]: firestoreSlotData,
        };
        if (isMounted) setTimetable(updatedTimetable);
        if (auth.currentUser?.uid) {
          scheduleFacultyNotifications(updatedTimetable, auth.currentUser.uid);
        }
      }
    } catch (error) {
      console.error("? Error saving slot:", error);
      if (isMounted) {
        Alert.alert("Error", "Failed to save timetable slot.");
        setLoading(false);
      }
    }
  };

  const handleDeleteSlot = () => {
    const { key } = selectedSlot;
    const entry = timetable[key];

    // Permission check for delete
    if (userRole === "cr" && entry?.createdByRole === "faculty") {
      Alert.alert(
        "Permission Denied",
        "Year Representatives cannot delete Faculty entries.",
      );
      return;
    }

    // Faculty can delete any slot now

    Alert.alert("Delete Entry", "Are you sure you want to delete this entry?", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: async () => {
          try {
            setLoading(true);
            const { day, timeSlot } = selectedSlot;
            const slotId = timeSlot.id;

            // Robust Resolution
            let year = entry?.year;
            if (!year) year = userRole === "cr" ? userClass : editClass;

            const targetDept = entry?.department || userDepartment;

            console.log(
              `[Delete] Attempting to delete: ${targetDept} / ${year} / ${day} / ${slotId}`,
            );

            if (!year || !targetDept) {
              throw new Error(
                `Context missing (Year: ${year}, Dept: ${targetDept})`,
              );
            }

            // Both Faculty and Rep delete from Firestore
            // MANDATORY Path: timetable/{dept}/{year}/{day}/slots/{slotId}
            const docRef = doc(
              db,
              "timetable",
              targetDept,
              year,
              day,
              "slots",
              slotId,
            );
            await deleteDoc(docRef);

            // Manual State Update for Instant Feedback
            if (isMounted) {
              setTimetable((prev) => {
                const updated = { ...prev };
                const key = `${day}-${slotId}`;
                delete updated[key];
                return updated;
              });

              setShowEditModal(false);
              setLoading(false);
              Alert.alert("Success", "Entry removed.");
            }
          } catch (error) {
            console.error("❌ Error deleting slot:", error);
            if (isMounted) {
              Alert.alert(
                "Error",
                "Failed to delete slot. Check console for details.",
              );
              setLoading(false);
            }
          }
        },
      },
    ]);
  };

  const handleSaveStatus = async (status) => {
    try {
      setLoading(true);
      const { day, timeSlot, entry } = selectedSlot;
      const slotId = timeSlot.id;
      const targetDept = entry.department || userDepartment;
      const year = normalizeYearName(entry.year);

      const docRef = doc(
        db,
        "timetable",
        targetDept,
        year,
        day,
        "slots",
        slotId,
      );

      // Map UI Options -> DB Value
      const clickedArrivalValue =
        status === "Faculty Arrived" ? "ARRIVED" : "NOT_ARRIVED";
      const currentArrivalValue = entry?.facultyArrivalStatus;

      // TOGGLE LOGIC: If clicking the same status, set everything to null
      if (currentArrivalValue === clickedArrivalValue) {
        // --- Hour-Based Restriction for CR ---
        if (userRole === "cr") {
          const now = new Date();
          const currentMinutes = now.getHours() * 60 + now.getMinutes();
          const slotStartMinutes = parseTimeToMinutes(timeSlot.startTime);
          const slotEndMinutes = parseTimeToMinutes(timeSlot.endTime);

          if (
            currentMinutes < slotStartMinutes ||
            currentMinutes > slotEndMinutes
          ) {
            if (isMounted) setLoading(false);
            Alert.alert(
              "Access Denied",
              "You can mark status only during the scheduled class time.",
            );
            return;
          }
        }

        await setDoc(
          docRef,
          {
            facultyArrivalStatus: null,
            classStatus: null,
            statusDate: null,
            statusMarkedAt: null,
            statusMarkedBy: null,
            date: null,
          },
          { merge: true },
        );

        setShowStatusModal(false);
        setLoading(false);
        Alert.alert("Success", "Status cleared.");
        return;
      }

      // Normal Selection Logic
      let arrivalStatus = "ARRIVED";
      let computedClassStatus = "BUSY";

      // --- Hour-Based Restriction for CR ---
      if (userRole === "cr") {
        const now = new Date();
        const currentMinutes = now.getHours() * 60 + now.getMinutes();
        const slotStartMinutes = parseTimeToMinutes(timeSlot.startTime);
        const slotEndMinutes = parseTimeToMinutes(timeSlot.endTime);

        if (
          currentMinutes < slotStartMinutes ||
          currentMinutes > slotEndMinutes
        ) {
          if (isMounted) setLoading(false);
          Alert.alert(
            "Access Denied",
            "You can mark status only during the scheduled class time.",
          );
          return;
        }
      }

      if (status === "Faculty Arrived") {
        arrivalStatus = "ARRIVED";
        computedClassStatus = "BUSY";
      } else if (status === "Faculty Not Arrived") {
        arrivalStatus = "NOT_ARRIVED";
        computedClassStatus = "FREE";
      }

      await setDoc(
        docRef,
        {
          facultyArrivalStatus: arrivalStatus,
          classStatus: computedClassStatus,
          statusDate: todayDateStr,
          date: todayDateStr,
          facultyId: entry.facultyId || null,
          department: targetDept,
          year: year,
          time: timeSlot.label,
          statusMarkedAt: new Date().toISOString(),
          statusMarkedBy: auth.currentUser?.uid || null,
        },
        { merge: true },
      );

      if (isMounted) {
        setShowStatusModal(false);
        setLoading(false);
        Alert.alert("Success", `Class status set to: ${status}`);
      }
    } catch (error) {
      console.error("? Error saving status:", error);
      if (isMounted) {
        Alert.alert("Error", "Failed to update class status.");
        setLoading(false);
      }
    }
  };

  const renderDayRow = (day, timeSlots, contextYear, showDayLabel = true) => {
    return (
      <View key={day} style={styles.dataRow}>
        {showDayLabel && (
          <View style={[styles.dayNameCell, { width: DAY_COLUMN_WIDTH }]}>
            <Text style={styles.dayNameText}>
              {day.substring(0, 3).toUpperCase()}
            </Text>
          </View>
        )}

        {timeSlots.map((slot) => {
          const slotKey = `${day}-${slot.id}`;
          const rawData = timetable[slotKey];

          // Faculty Isolation: Only see relevant entries (filtered in state)
          const classData = rawData;

          const hasSecondary = classData?.secondaryEntries?.length > 0;

          // Lunch check needs the specific year context
          // Only apply visually for Year Reps
          const isLunch =
            userRole === "cr" && contextYear
              ? IS_LUNCH_SLOT(day, slot.id, contextYear)
              : false;

          return (
            <TouchableOpacity
              key={slotKey}
              activeOpacity={isLunch ? 1 : 0.7}
              style={[
                styles.dataCell,
                { width: SLOT_WIDTH },
                classData && styles.dataCellFilled,
                classData?.isPrimary && styles.dataCellPrimary,
                userRole === "faculty" && classData && styles.facultyOwnCell,
                classData?.isRepPlaceholder && styles.localRepEntryCell,
                isLunch && styles.lunchBreakCell,
              ]}
              onPress={() => !isLunch && handleSlotPress(day, slot)}
              onLongPress={() => {
                if (!isLunch && classData) {
                  setDetailSubject(classData);
                  setDetailModalVisible(true);
                }
              }}
            >
              {isLunch ? (
                <Text style={styles.lunchBreakText}>Lunch{"\n"}Break</Text>
              ) : (
                <>
                  {userRole === "faculty" ? (
                    <>
                      {classData?.year && (
                        <Text style={styles.cellYearText}>
                          {classData.year}{" "}
                          {classData.createdByRole === "rep" ? "(P)" : ""}
                        </Text>
                      )}
                      {classData?.subjectName && (
                        <>
                          <Text
                            style={styles.cellSubjectNameDisplay}
                            numberOfLines={1}
                          >
                            {classData.subjectShortName ||
                              classData.subjectName}
                          </Text>
                          {classData.subjectCode && (
                            <Text
                              style={styles.cellSubjectCodeDisplay}
                              numberOfLines={1}
                            >
                              {classData.subjectCode}
                            </Text>
                          )}
                        </>
                      )}
                    </>
                  ) : (
                    <>
                      {classData?.subjectName && (
                        <>
                          <Text
                            style={styles.cellSubjectNameDisplayRep}
                            numberOfLines={1}
                          >
                            {classData.subjectShortName ||
                              classData.subjectName}
                          </Text>
                          {classData.subjectCode && (
                            <Text
                              style={styles.cellSubjectCodeDisplayRep}
                              numberOfLines={1}
                            >
                              {classData.subjectCode}
                            </Text>
                          )}
                        </>
                      )}
                      {classData?.facultyName && (
                        <Text style={styles.cellFaculty} numberOfLines={2}>
                          {classData.facultyName}
                        </Text>
                      )}
                      {(() => {
                        const isCurrentHour =
                          currentTimeMinutes >=
                            parseTimeToMinutes(slot.startTime) &&
                          currentTimeMinutes <=
                            parseTimeToMinutes(slot.endTime);
                        const isToday = day === currentDayName;

                        if (
                          classData?.classStatus &&
                          classData?.statusDate === todayDateStr &&
                          isCurrentHour &&
                          isToday
                        ) {
                          return (
                            <View
                              style={[
                                styles.statusBadge,
                                {
                                  backgroundColor:
                                    classData.classStatus === "BUSY" ||
                                    classData.classStatus === "Faculty Arrived"
                                      ? "#10B981"
                                      : classData.classStatus === "FREE" ||
                                          classData.classStatus ===
                                            "Faculty Not Arrived"
                                        ? "#EF4444"
                                        : classData.classStatus === "LATE" ||
                                            classData.classStatus === "Late"
                                          ? "#F1C40F"
                                          : "#8B5CF6",
                                },
                              ]}
                            >
                              <Text style={styles.statusBadgeText}>
                                {classData.facultyArrivalStatus === "ARRIVED"
                                  ? "ARRIVED"
                                  : classData.facultyArrivalStatus ===
                                      "NOT_ARRIVED"
                                    ? "NOT ARRIVED"
                                    : classData.classStatus}
                              </Text>
                            </View>
                          );
                        }
                        return null;
                      })()}
                    </>
                  )}
                </>
              )}

              {hasSecondary && userRole === "faculty" && !isLunch && (
                <View style={styles.secondaryIndicator}>
                  <Ionicons name="layers-outline" size={10} color="#6366f1" />
                  <Text style={styles.secondaryText}>
                    +{classData.secondaryEntries.length}
                  </Text>
                </View>
              )}
            </TouchableOpacity>
          );
        })}
      </View>
    );
  };

  const renderTimetableGrid = () => {
    const mondayToThursday = DAYS.slice(0, 4);

    // Determine which slot definitions to use for headers and rows
    let weekdaySlots, fridaySlots, viewerYear;

    if (userRole === "cr") {
      viewerYear = userClass;
      weekdaySlots = getTimeSlotsForDay("Monday", viewerYear);
      fridaySlots = getTimeSlotsForDay("Friday", viewerYear);
    } else {
      // Faculty view: show all 8 slots from Year 1 range to act as master grid
      viewerYear = "Year 1";
      weekdaySlots = YEAR1_WEEKDAY_SLOTS;
      fridaySlots = YEAR1_FRIDAY_SLOTS;
    }

    return (
      <View style={styles.timetableContainer}>
        <View style={{ flexDirection: "row" }}>
          {/* FIXED DAY COLUMN */}
          <View
            style={{
              width: DAY_COLUMN_WIDTH,
              borderRightWidth: 1,
              borderRightColor: "#E2E8F0",
              backgroundColor: "#F8FAFC",
            }}
          >
            {/* MON-THU SECTION */}
            {/* Time Header for Mon-Thu */}
            <View
              style={[
                styles.timeRowHeader,
                { width: DAY_COLUMN_WIDTH, height: 44, borderRightWidth: 0 },
              ]}
            >
              <View
                style={[
                  styles.cornerCellBlank,
                  { width: DAY_COLUMN_WIDTH, height: "100%" },
                ]}
              />
            </View>
            {mondayToThursday.map((day) => (
              <View
                key={`label-${day}`}
                style={[
                  styles.dayNameCell,
                  {
                    width: DAY_COLUMN_WIDTH,
                    height: 91,
                    borderRightWidth: 0,
                    borderBottomWidth: 1,
                    borderBottomColor: "#F1F5F9",
                  },
                ]}
              >
                <Text style={styles.dayNameText}>
                  {day.substring(0, 3).toUpperCase()}
                </Text>
              </View>
            ))}

            {/* Time Header for Fri */}
            <View
              style={[
                styles.timeRowHeader,
                { width: DAY_COLUMN_WIDTH, height: 44, borderRightWidth: 0 },
              ]}
            >
              <View
                style={[
                  styles.cornerCellBlank,
                  { width: DAY_COLUMN_WIDTH, height: "100%" },
                ]}
              />
            </View>
            <View
              style={[
                styles.dayNameCell,
                {
                  width: DAY_COLUMN_WIDTH,
                  height: 91,
                  borderRightWidth: 0,
                  borderBottomWidth: 1,
                  borderBottomColor: "#F1F5F9",
                },
              ]}
            >
              <Text style={styles.dayNameText}>FRI</Text>
            </View>
          </View>

          {/* SCROLLABLE SLOTS */}
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            <View>
              {/* MON-THU Time Header */}
              <View style={[styles.timeRowHeader, { height: 44 }]}>
                {weekdaySlots.map((slot) => (
                  <View
                    key={slot.id}
                    style={[styles.timeHeaderCell, { width: SLOT_WIDTH }]}
                  >
                    <Text style={styles.timeHeaderText}>{slot.label}</Text>
                  </View>
                ))}
              </View>
              {mondayToThursday.map((day) =>
                renderDayRow(day, weekdaySlots, viewerYear, false),
              )}

              {/* FRIDAY Time Header */}
              <View style={[styles.timeRowHeader, { height: 44 }]}>
                {fridaySlots.map((slot) => (
                  <View
                    key={slot.id}
                    style={[styles.timeHeaderCell, { width: SLOT_WIDTH }]}
                  >
                    <Text style={styles.timeHeaderText}>{slot.label}</Text>
                  </View>
                ))}
              </View>
              {renderDayRow("Friday", fridaySlots, viewerYear, false)}
            </View>
          </ScrollView>
        </View>
      </View>
    );
  };

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          style={styles.backButton}
        >
          <Ionicons name="chevron-back" size={24} color="#0F172A" />
        </TouchableOpacity>

        <View style={styles.headerSelectionContainer}>
          <Text style={styles.headerTitle}>Timetable</Text>
          {userRole === "cr" && (
            <View style={styles.headerPickers}>
              {/* Main Screen Department Picker */}
              <View style={styles.headerPickerWrapper}>
                <Picker
                  selectedValue={userDepartment || ""}
                  onValueChange={(val) => {
                    lastPickerInteractionTime.current = Date.now();
                    if (val) setUserDepartment(val);
                  }}
                  style={styles.headerPicker}
                  dropdownIconColor="#3B82F6"
                >
                  <Picker.Item
                    label={userDepartment || "Dept"}
                    value={userDepartment || ""}
                  />
                  {(availableDepartments || []).map((d) => (
                    <Picker.Item
                      key={d.id}
                      label={d.name || d.id}
                      value={d.id}
                    />
                  ))}
                </Picker>
              </View>

              <TouchableOpacity
                style={styles.headerYearButton}
                onPress={() => setShowYearDropdown(true)}
              >
                <Text style={styles.headerYearText}>{userClass || "Year"}</Text>
                <Ionicons name="chevron-down" size={14} color="#64748B" />
              </TouchableOpacity>
            </View>
          )}
        </View>

        <View style={styles.headerRight}>
          <View style={styles.roleBadge}>
            <Text style={styles.roleBadgeText}>
              {userRole === "faculty" ? "FACULTY" : "CR"}
            </Text>
          </View>
        </View>
      </View>

      {loading ? (
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color="#3B82F6" />
          <Text style={styles.loadingText}>Syncing Schedule...</Text>
        </View>
      ) : (
        <>
          <View style={styles.timetableWrapper}>{renderTimetableGrid()}</View>

          {/* Rep Info Bar */}
          {userRole === "cr" && (
            <View style={styles.repInfoBar}>
              <Text style={styles.repInfoText}>
                Add entries only in empty slots. Faculty updates replace them.
                Mark class status here.
              </Text>
            </View>
          )}
        </>
      )}

      <Modal visible={showStatusModal} transparent animationType="fade">
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Mark Class Status</Text>
              <TouchableOpacity onPress={() => setShowStatusModal(false)}>
                <Ionicons name="close-circle" size={32} color="#64748B" />
              </TouchableOpacity>
            </View>

            <View style={styles.statusInfo}>
              <Text style={styles.statusInfoHeader}>
                {selectedSlot?.entry?.subjectName}
              </Text>
              <Text style={styles.statusInfoSub}>
                {selectedSlot?.entry?.facultyName}
              </Text>
            </View>

            <Text style={styles.inputLabel}>Select Arrival Status</Text>
            <View style={styles.statusOptionsContainer}>
              {statusOptions.map((status) => {
                const isActive =
                  (status === "Faculty Arrived" &&
                    selectedSlot?.entry?.classStatus === "BUSY") ||
                  (status === "Faculty Not Arrived" &&
                    selectedSlot?.entry?.classStatus === "FREE") ||
                  (status === "Late" &&
                    selectedSlot?.entry?.classStatus === "LATE") ||
                  selectedSlot?.entry?.classStatus === status;

                // Time restriction check for UI state
                let isTimeValid = true;
                if (userRole === "cr" && selectedSlot?.timeSlot) {
                  const now = new Date();
                  const currentMinutes = now.getHours() * 60 + now.getMinutes();
                  const slotStartMinutes = parseTimeToMinutes(
                    selectedSlot.timeSlot.startTime,
                  );
                  const slotEndMinutes = parseTimeToMinutes(
                    selectedSlot.timeSlot.endTime,
                  );
                  isTimeValid =
                    currentMinutes >= slotStartMinutes &&
                    currentMinutes <= slotEndMinutes;
                }

                return (
                  <TouchableOpacity
                    key={status}
                    disabled={userRole === "cr" && !isTimeValid}
                    style={[
                      styles.statusOptionButton,
                      isActive && styles.statusOptionButtonSelected,
                      userRole === "cr" &&
                        !isTimeValid &&
                        styles.statusOptionButtonDisabled,
                    ]}
                    onPress={() => handleSaveStatus(status)}
                  >
                    <Text
                      style={[
                        styles.statusOptionText,
                        isActive && styles.statusOptionTextSelected,
                        userRole === "cr" &&
                          !isTimeValid && { color: "#bdc3c7" },
                      ]}
                    >
                      {status}
                    </Text>
                    {isActive && (
                      <Ionicons
                        name="checkmark-circle"
                        size={20}
                        color="#2563EB"
                      />
                    )}
                  </TouchableOpacity>
                );
              })}
            </View>

            {userRole === "cr" &&
              selectedSlot?.timeSlot &&
              (() => {
                const now = new Date();
                const currentMinutes = now.getHours() * 60 + now.getMinutes();
                const slotStartMinutes = parseTimeToMinutes(
                  selectedSlot.timeSlot.startTime,
                );
                const slotEndMinutes = parseTimeToMinutes(
                  selectedSlot.timeSlot.endTime,
                );
                const isTimeValid =
                  currentMinutes >= slotStartMinutes &&
                  currentMinutes <= slotEndMinutes;

                if (!isTimeValid) {
                  return (
                    <View style={styles.timeWarningContainer}>
                      <Ionicons
                        name="alert-circle-outline"
                        size={16}
                        color="#e67e22"
                      />
                      <Text style={styles.timeWarningText}>
                        You can mark status only during the scheduled class
                        time.
                      </Text>
                    </View>
                  );
                }
                return null;
              })()}
          </View>
        </View>
      </Modal>

      <Modal visible={showEditModal} transparent animationType="slide">
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>
                {selectedSlot
                  ? `${selectedSlot.day} - ${selectedSlot.timeSlot.label}`
                  : "Slot Details"}
              </Text>
              <TouchableOpacity onPress={() => setShowEditModal(false)}>
                <Ionicons name="close-circle" size={32} color="#64748B" />
              </TouchableOpacity>
            </View>

            {/* Scrollable Content */}
            <ScrollView
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={{ paddingBottom: 20 }}
            >
              <Text style={styles.inputLabel}>Scheme *</Text>
              <View style={styles.pickerContainer}>
                <Picker
                  selectedValue={selectedSchemeId || ""}
                  onValueChange={(val) => {
                    console.log(`[Timetable] Scheme selected: "${val}"`);
                    lastPickerInteractionTime.current = Date.now();
                    setSelectedSchemeId(val === "" ? null : val);
                  }}
                  style={styles.picker}
                >
                  <Picker.Item
                    label={
                      availableSchemes.length === 0
                        ? "No schemes available"
                        : "Select Scheme"
                    }
                    value=""
                  />
                  {(availableSchemes || []).map((scheme) => (
                    <Picker.Item
                      key={scheme.id}
                      label={`Scheme ${scheme.id}`}
                      value={scheme.id}
                    />
                  ))}
                </Picker>
              </View>

              {selectedSchemeId && (
                <>
                  <Text style={styles.inputLabel}>Department *</Text>
                  <View style={styles.pickerContainer}>
                    <Picker
                      selectedValue={selectedDeptId || ""}
                      onValueChange={(val) => {
                        lastPickerInteractionTime.current = Date.now();
                        setSelectedDeptId(val === "" ? null : val);
                        if (
                          availableDepartments &&
                          availableDepartments.length > 0
                        ) {
                          const dept = availableDepartments.find(
                            (d) => d.id === val,
                          );
                          setEditDepartment(dept ? dept.name : null);
                        }
                      }}
                      style={styles.picker}
                    >
                      <Picker.Item
                        label={
                          loadingDepts
                            ? "Loading Departments..."
                            : availableDepartments.length === 0
                              ? "No departments available"
                              : "Select Department"
                        }
                        value=""
                      />
                      {(availableDepartments || []).map((dept) => (
                        <Picker.Item
                          key={dept.id}
                          label={dept.name || dept.id}
                          value={dept.id}
                        />
                      ))}
                    </Picker>
                  </View>
                </>
              )}

              {selectedDeptId && (
                <>
                  <Text style={styles.inputLabel}>Year *</Text>
                  <View style={styles.pickerContainer}>
                    <Picker
                      selectedValue={selectedYearId || ""}
                      onValueChange={(val) => {
                        lastPickerInteractionTime.current = Date.now();
                        setSelectedYearId(val === "" ? null : val);
                        if (val && typeof val === "string") {
                          const num = val.replace("year_", "");
                          setEditClass(`Year ${num}`);
                        }
                      }}
                      style={styles.picker}
                    >
                      <Picker.Item
                        label={
                          availableYearsForScheme.length === 0
                            ? "No years found"
                            : "Select Year"
                        }
                        value=""
                      />
                      {(availableYearsForScheme || []).map((year) => (
                        <Picker.Item
                          key={year.id}
                          label={(year.label || year.id || "").replace(
                            "year_",
                            "Year ",
                          )}
                          value={year.id}
                        />
                      ))}
                    </Picker>
                  </View>
                </>
              )}

              {selectedYearId && (
                <>
                  <Text style={styles.inputLabel}>Semester *</Text>
                  <View style={styles.pickerContainer}>
                    <Picker
                      selectedValue={selectedSemId || ""}
                      onValueChange={(val) => {
                        lastPickerInteractionTime.current = Date.now();
                        setSelectedSemId(val === "" ? null : val);
                      }}
                      style={styles.picker}
                    >
                      <Picker.Item
                        label={
                          availableSemesters.length === 0
                            ? "No semesters found"
                            : "Select Semester"
                        }
                        value=""
                      />
                      {(availableSemesters || []).map((sem) => (
                        <Picker.Item
                          key={sem.id}
                          label={(sem.label || sem.id || "").replace(
                            "sem_",
                            "Semester ",
                          )}
                          value={sem.id}
                        />
                      ))}
                    </Picker>
                  </View>
                </>
              )}

              {selectedSemId && (
                <>
                  <Text style={styles.inputLabel}>Subject *</Text>
                  <View style={styles.pickerContainer}>
                    <Picker
                      selectedValue={selectedSubjectObj?.id || ""}
                      onValueChange={(val) => {
                        lastPickerInteractionTime.current = Date.now();
                        if (availableSubjects && availableSubjects.length > 0) {
                          const sub = availableSubjects.find(
                            (s) => s.id === val,
                          );
                          setSelectedSubjectObj(sub || null);
                        }
                      }}
                      style={styles.picker}
                    >
                      <Picker.Item
                        label={
                          availableSubjects.length === 0
                            ? "No subjects available"
                            : "Select Subject"
                        }
                        value=""
                      />
                      {(availableSubjects || []).map((sub) => {
                        const subjectName =
                          sub.fullName || sub.name || sub.subjectName || "";
                        const subjectCode =
                          sub.code || sub.subjectCode || sub.id || "";
                        const displayLabel = subjectName
                          ? `${subjectName} (${subjectCode})`
                          : subjectCode;
                        return (
                          <Picker.Item
                            key={sub.id}
                            label={displayLabel}
                            value={sub.id}
                          />
                        );
                      })}
                    </Picker>
                  </View>
                </>
              )}

              <View style={styles.timeRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.inputLabel}>Start Time *</Text>
                  <TextInput
                    style={[styles.input, styles.disabledInput]}
                    placeholder="09:00"
                    value={startTime}
                    editable={false}
                    placeholderTextColor="#94A3B8"
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.inputLabel}>End Time *</Text>
                  <TextInput
                    style={[styles.input, styles.disabledInput]}
                    placeholder="10:00"
                    value={endTime}
                    editable={false}
                    placeholderTextColor="#94A3B8"
                  />
                </View>
              </View>

              {/* Status Toggles for Rep (or Faculty if desired) */}
              {userRole === "cr" && (
                <View style={{ marginBottom: 20 }}>
                  <Text style={styles.inputLabel}>
                    Faculty Status (Optional)
                  </Text>
                  <View style={styles.statusOptionsContainer}>
                    {(() => {
                      const now = new Date();
                      const currentMinutes =
                        now.getHours() * 60 + now.getMinutes();
                      const slotStartMinutes = parseTimeToMinutes(
                        selectedSlot?.timeSlot?.startTime,
                      );
                      const slotEndMinutes = parseTimeToMinutes(
                        selectedSlot?.timeSlot?.endTime,
                      );
                      const isTimeValid =
                        currentMinutes >= slotStartMinutes &&
                        currentMinutes <= slotEndMinutes;

                      return (
                        <>
                          <TouchableOpacity
                            disabled={!isTimeValid}
                            style={[
                              styles.statusOptionButton,
                              (editStatus === "ARRIVED" ||
                                editStatus === "BUSY") &&
                                styles.statusOptionButtonSelected,
                              !isTimeValid && styles.statusOptionButtonDisabled,
                            ]}
                            onPress={() =>
                              setEditStatus((prev) =>
                                prev === "ARRIVED" || prev === "BUSY"
                                  ? null
                                  : "ARRIVED",
                              )
                            }
                          >
                            <Text
                              style={[
                                styles.statusOptionText,
                                (editStatus === "ARRIVED" ||
                                  editStatus === "BUSY") &&
                                  styles.statusOptionTextSelected,
                                !isTimeValid && { color: "#bdc3c7" },
                              ]}
                            >
                              Faculty Arrived
                            </Text>
                            {(editStatus === "ARRIVED" ||
                              editStatus === "BUSY") && (
                              <Ionicons
                                name="checkmark-circle"
                                size={20}
                                color="#2563EB"
                              />
                            )}
                          </TouchableOpacity>

                          <TouchableOpacity
                            disabled={!isTimeValid}
                            style={[
                              styles.statusOptionButton,
                              (editStatus === "NOT_ARRIVED" ||
                                editStatus === "FREE") &&
                                styles.statusOptionButtonSelected,
                              !isTimeValid && styles.statusOptionButtonDisabled,
                            ]}
                            onPress={() =>
                              setEditStatus((prev) =>
                                prev === "NOT_ARRIVED" || prev === "FREE"
                                  ? null
                                  : "NOT_ARRIVED",
                              )
                            }
                          >
                            <Text
                              style={[
                                styles.statusOptionText,
                                (editStatus === "NOT_ARRIVED" ||
                                  editStatus === "FREE") &&
                                  styles.statusOptionTextSelected,
                                !isTimeValid && { color: "#bdc3c7" },
                              ]}
                            >
                              Faculty Not Arrived
                            </Text>
                            {(editStatus === "NOT_ARRIVED" ||
                              editStatus === "FREE") && (
                              <Ionicons
                                name="checkmark-circle"
                                size={20}
                                color="#2563EB"
                              />
                            )}
                          </TouchableOpacity>
                        </>
                      );
                    })()}
                  </View>
                  {(() => {
                    const now = new Date();
                    const currentMinutes =
                      now.getHours() * 60 + now.getMinutes();
                    const slotStartMinutes = parseTimeToMinutes(
                      selectedSlot?.timeSlot?.startTime,
                    );
                    const slotEndMinutes = parseTimeToMinutes(
                      selectedSlot?.timeSlot?.endTime,
                    );
                    const isTimeValid =
                      currentMinutes >= slotStartMinutes &&
                      currentMinutes <= slotEndMinutes;
                    if (!isTimeValid) {
                      return (
                        <View style={styles.timeWarningContainer}>
                          <Ionicons
                            name="alert-circle-outline"
                            size={16}
                            color="#e67e22"
                          />
                          <Text style={styles.timeWarningText}>
                            You can mark status only during the scheduled class
                            time.
                          </Text>
                        </View>
                      );
                    }
                    return null;
                  })()}
                </View>
              )}

              <TouchableOpacity
                style={[
                  styles.submitButton,
                  (!selectedSubjectObj ||
                    !selectedSchemeId ||
                    !selectedDeptId ||
                    !selectedYearId ||
                    !selectedSemId) && { backgroundColor: "#94A3B8" },
                ]}
                onPress={() => handleSaveSlot()}
                disabled={
                  !selectedSubjectObj ||
                  !selectedSchemeId ||
                  !selectedDeptId ||
                  !selectedYearId ||
                  !selectedSemId
                }
              >
                <Text style={styles.submitButtonText}>Confirm & Save</Text>
              </TouchableOpacity>

              {timetable[selectedSlot?.key] &&
                (userRole === "faculty" ||
                  (userRole === "cr" &&
                    timetable[selectedSlot?.key]?.createdByRole === "rep")) && (
                  <TouchableOpacity
                    style={styles.deleteButtonModal}
                    onPress={handleDeleteSlot}
                  >
                    <Ionicons name="trash-outline" size={22} color="#EF4444" />
                    <Text style={styles.deleteButtonText}>Remove Entry</Text>
                  </TouchableOpacity>
                )}
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* Subject Details Modal (Interaction Popup) */}
      <Modal visible={detailModalVisible} transparent animationType="fade">
        <View style={styles.modalOverlay}>
          <View style={[styles.modalContent, { paddingBottom: 30 }]}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Subject Details</Text>
              <TouchableOpacity onPress={() => setDetailModalVisible(false)}>
                <Ionicons name="close-circle" size={32} color="#64748B" />
              </TouchableOpacity>
            </View>

            <View style={styles.statusInfo}>
              <Text style={styles.inputLabel}>Full Name</Text>
              <Text style={styles.statusInfoHeader}>
                {detailSubject?.subjectFullName ||
                  detailSubject?.subjectName ||
                  "N/A"}
              </Text>

              <Text style={styles.inputLabel}>Subject Code</Text>
              <Text style={styles.statusInfoSub}>
                {detailSubject?.subjectCode || "No Code"}
              </Text>

              <Text style={styles.inputLabel}>Year & Department</Text>
              <Text style={styles.statusInfoSub}>
                {detailSubject?.year} - {detailSubject?.department}
              </Text>

              <Text style={styles.inputLabel}>Faculty</Text>
              <Text style={styles.statusInfoSub}>
                {detailSubject?.facultyName || "Unknown"}
              </Text>
            </View>

            {detailSubject?.facultyId &&
              auth.currentUser?.uid &&
              detailSubject.facultyId === auth.currentUser.uid && (
                <TouchableOpacity
                  style={styles.submitButton}
                  onPress={() => {
                    setDetailModalVisible(false);
                    handleEditSlot({
                      day: detailSubject.day,
                      timeSlot: getTimeSlotsForDay(
                        detailSubject.day,
                        detailSubject.year,
                      ).find((s) => s.id === detailSubject.slotId),
                      key: `${detailSubject.day}-${detailSubject.slotId}`,
                    });
                  }}
                >
                  <Text style={styles.submitButtonText}>Edit This Slot</Text>
                </TouchableOpacity>
              )}

            {userRole === "cr" && (
              <TouchableOpacity
                style={styles.submitButton}
                onPress={() => {
                  setDetailModalVisible(false);
                  setSelectedSlot({
                    day: detailSubject.day,
                    timeSlot: getTimeSlotsForDay(
                      detailSubject.day,
                      detailSubject.year,
                    ).find((s) => s.id === detailSubject.slotId),
                    entry: detailSubject,
                    key: `${detailSubject.day}-${detailSubject.slotId}`,
                  });
                  setShowStatusModal(true);
                }}
              >
                <Text style={styles.submitButtonText}>Mark Class Status</Text>
              </TouchableOpacity>
            )}
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#F8FAFC",
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 14, // Increased padding
    backgroundColor: "#FFFFFF",
    borderBottomWidth: 1,
    borderBottomColor: "#E2E8F0",
    elevation: 3,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 3,
  },
  headerSelectionContainer: {
    flex: 1,
    marginLeft: 10,
  },
  headerPickers: {
    flexDirection: "row",
    alignItems: "center",
    marginTop: 2,
  },
  headerPickerWrapper: {
    height: 30,
    width: 120,
    justifyContent: "center",
    backgroundColor: "#F1F5F9",
    borderRadius: 6,
    marginRight: 8,
    overflow: "hidden",
  },
  headerPicker: {
    height: 40,
    width: 140,
    transform: [{ scale: 0.8 }, { translateX: -10 }],
    color: "#0F172A",
  },
  headerYearButton: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#F1F5F9",
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  headerYearText: {
    fontSize: 12,
    fontWeight: "600",
    color: "#0F172A",
    marginRight: 4,
  },
  roleBadge: {
    backgroundColor: "#3B82F6",
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 4,
  },
  roleBadgeText: {
    color: "#FFFFFF",
    fontSize: 10,
    fontWeight: "800",
  },
  backButton: {
    padding: 8, // Increased hit area
    marginRight: 4,
  },
  shadowOffset: { width: 0, height: 4 },
  shadowOpacity: 0.1,
  shadowRadius: 12,
  headerTitle: {
    fontSize: 22,
    fontWeight: "800",
    color: "#0F172A",
    letterSpacing: -0.6,
  },
  headerRight: {
    flexDirection: "row",
    alignItems: "center",
  },
  deptBadge: {
    backgroundColor: "#3B82F6",
    color: "#FFFFFF",
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 10,
    fontSize: 12,
    fontWeight: "800",
    overflow: "hidden",
  },
  loadingContainer: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: "#F8FAFC",
  },
  loadingText: {
    marginTop: 16,
    fontSize: 15,
    color: "#64748B",
    fontWeight: "600",
  },
  timetableWrapper: {
    flex: 1,
    padding: 16,
  },
  timetableContainer: {
    backgroundColor: "#FFFFFF",
    borderRadius: 16,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: "#E2E8F0",
    elevation: 4,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 4,
  },
  sectionHeader: {
    backgroundColor: "#F1F5F9",
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderTopWidth: 1,
    borderTopColor: "#E2E8F0",
  },
  sectionHeaderText: {
    fontSize: getResponsiveFontSize(11),
    fontWeight: "900",
    color: "#334155",
    letterSpacing: 1,
  },
  timeRowHeader: {
    flexDirection: "row",
    backgroundColor: "#F8FAFC",
    borderBottomWidth: 1,
    borderBottomColor: "#E2E8F0",
  },
  cornerCellBlank: {
    borderRightWidth: 1,
    borderRightColor: "#E2E8F0",
  },
  timeHeaderCell: {
    paddingVertical: 10,
    alignItems: "center",
    borderRightWidth: 1,
    borderRightColor: "#E2E8F0",
    justifyContent: "center",
  },
  timeHeaderText: {
    fontSize: getResponsiveFontSize(9),
    fontWeight: "800",
    color: "#64748B",
    textAlign: "center",
  },
  dataRow: {
    flexDirection: "row",
    borderBottomWidth: 1,
    borderBottomColor: "#F1F5F9",
  },
  dayNameCell: {
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: "#F8FAFC",
    borderRightWidth: 1,
    borderRightColor: "#E2E8F0",
  },
  dayNameText: {
    fontSize: getResponsiveFontSize(11),
    fontWeight: "700",
    color: "#475569",
    textAlign: "center",
  },
  dataCell: {
    height: 90,
    padding: 6,
    borderRightWidth: 1,
    borderRightColor: "#F1F5F9",
    justifyContent: "center",
    alignItems: "center",
    overflow: "hidden",
  },
  dataCellFilled: {
    backgroundColor: "#FFFFFF",
  },
  dataCellPrimary: {
    borderLeftWidth: 3,
    borderLeftColor: "#3B82F6",
  },
  facultyOwnCell: {
    backgroundColor: "#EFF6FF",
  },
  cellYearText: {
    fontSize: getResponsiveFontSize(11),
    fontWeight: "900",
    color: "#1E293B",
    marginBottom: 4,
  },
  cellSubjectDisplay: {
    fontSize: getResponsiveFontSize(10),
    fontWeight: "700",
    color: "#1E293B",
    textAlign: "center",
  },
  cellSubjectNameDisplay: {
    fontSize: getResponsiveFontSize(10),
    fontWeight: "700",
    color: "#1E293B",
    textAlign: "center",
    marginBottom: 2,
  },
  cellSubjectCodeDisplay: {
    fontSize: getResponsiveFontSize(8),
    fontWeight: "500",
    color: "#94A3B8",
    textAlign: "center",
  },
  cellSubjectDisplayRep: {
    fontSize: getResponsiveFontSize(11),
    fontWeight: "900",
    color: "#1E293B",
    marginBottom: 2,
    textAlign: "center",
  },
  cellSubjectNameDisplayRep: {
    fontSize: getResponsiveFontSize(10),
    fontWeight: "700",
    color: "#1E293B",
    textAlign: "center",
    marginBottom: 2,
  },
  cellSubjectCodeDisplayRep: {
    fontSize: getResponsiveFontSize(8),
    fontWeight: "500",
    color: "#94A3B8",
    textAlign: "center",
  },
  cellFaculty: {
    fontSize: getResponsiveFontSize(8),
    color: "#64748B",
    textAlign: "center",
    fontWeight: "600",
  },
  secondaryIndicator: {
    position: "absolute",
    bottom: 4,
    right: 4,
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#EEF2FF",
    paddingHorizontal: 4,
    paddingVertical: 2,
    borderRadius: 4,
  },
  secondaryText: {
    fontSize: 8,
    color: "#4F46E5",
    fontWeight: "700",
    marginLeft: 2,
  },
  lunchBreakCell: {
    backgroundColor: "#F1F5F9",
    justifyContent: "center",
    alignItems: "center",
    borderLeftWidth: 4,
    borderLeftColor: "#64748B",
  },
  lunchBreakText: {
    fontSize: getResponsiveFontSize(9),
    fontWeight: "900",
    color: "#64748B",
    textAlign: "center",
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  infoBox: {
    backgroundColor: "#FFFFFF",
    borderRadius: 16,
    paddingVertical: 18,
    paddingHorizontal: 22,
    flexDirection: "row",
    alignItems: "center",
    marginHorizontal: 16,
    marginBottom: 30,
    borderWidth: 1.5,
    borderColor: "#E2E8F0",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 8,
    elevation: 2,
  },
  infoText: {
    fontSize: 13,
    color: "#334155",
    marginLeft: 14,
    flex: 1,
    lineHeight: 20,
    fontWeight: "600",
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: "rgba(15, 23, 42, 0.75)",
    justifyContent: "flex-end",
  },
  modalContent: {
    backgroundColor: "#FFFFFF",
    borderTopLeftRadius: 32,
    borderTopRightRadius: 32,
    paddingTop: 12,
    paddingBottom: 48,
    paddingHorizontal: 28,
    maxHeight: "90%",
  },
  modalHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: 24,
    borderBottomWidth: 1.5,
    borderBottomColor: "#F1F5F9",
    marginBottom: 24,
  },
  modalTitle: {
    fontSize: 22,
    fontWeight: "800",
    color: "#0F172A",
    letterSpacing: -0.8,
  },
  inputLabel: {
    fontSize: 14,
    fontWeight: "800",
    color: "#334155",
    marginBottom: 10,
    marginTop: 14,
  },
  input: {
    height: 56,
    borderWidth: 2,
    borderColor: "#F1F5F9",
    borderRadius: 14,
    paddingHorizontal: 18,
    fontSize: 16,
    color: "#0F172A",
    backgroundColor: "#F8FAFC",
    fontWeight: "500",
  },
  disabledInput: {
    backgroundColor: "#F1F5F9",
    borderColor: "#F1F5F9",
    color: "#94A3B8",
  },
  pickerContainer: {
    height: 56,
    borderWidth: 2,
    borderColor: "#F1F5F9",
    borderRadius: 14,
    backgroundColor: "#F8FAFC",
    overflow: "hidden",
    justifyContent: "center",
  },
  picker: {
    color: "#0F172A",
  },
  timeRow: {
    flexDirection: "row",
    gap: 18,
    marginTop: 10,
  },
  submitButton: {
    backgroundColor: "#2563EB",
    borderRadius: 16,
    height: 60,
    justifyContent: "center",
    alignItems: "center",
    marginTop: 36,
    shadowColor: "#2563EB",
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.35,
    shadowRadius: 12,
    elevation: 6,
  },
  submitButtonText: {
    fontSize: 18,
    fontWeight: "800",
    color: "#FFFFFF",
    letterSpacing: 0.5,
  },
  deleteButtonModal: {
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    paddingTop: 28,
    marginTop: 10,
  },
  deleteButtonText: {
    fontSize: 16,
    fontWeight: "700",
    color: "#EF4444",
    marginLeft: 10,
  },
  customDropdownContainer: {
    position: "relative",
    zIndex: 1000,
  },
  customPickerButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 18,
    paddingVertical: 16,
    backgroundColor: "#F8FAFC",
    borderRadius: 14,
    borderWidth: 2,
    borderColor: "#F1F5F9",
  },
  customPickerText: {
    fontSize: 16,
    color: "#0F172A",
    fontWeight: "500",
  },
  dropdownList: {
    position: "absolute",
    top: 60,
    left: 0,
    right: 0,
    backgroundColor: "#FFFFFF",
    borderRadius: 14,
    borderWidth: 2,
    borderColor: "#E2E8F0",
    maxHeight: 200,
    zIndex: 1000,
    elevation: 5,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.1,
    shadowRadius: 8,
  },
  dropdownItem: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: "#F1F5F9",
  },
  dropdownItemSelected: {
    backgroundColor: "#EFF6FF",
  },
  dropdownItemText: {
    fontSize: 16,
    color: "#0F172A",
    fontWeight: "500",
  },
  dropdownItemTextSelected: {
    color: "#2563EB",
    fontWeight: "700",
  },
  statusBadge: {
    marginTop: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 20,
    alignSelf: "center",
  },
  statusBadgeText: {
    fontSize: getResponsiveFontSize(8),
    color: "#FFFFFF",
    fontWeight: "900",
    textAlign: "center",
    letterSpacing: 0.3,
  },
  statusInfo: {
    backgroundColor: "#F8FAFC",
    padding: 16,
    borderRadius: 12,
    marginBottom: 20,
    borderWidth: 1,
    borderColor: "#E2E8F0",
  },
  statusInfoHeader: {
    fontSize: 18,
    fontWeight: "800",
    color: "#0F172A",
  },
  statusInfoSub: {
    fontSize: 14,
    color: "#64748B",
    marginTop: 2,
  },
  statusOptionsContainer: {
    gap: 12,
  },
  statusOptionButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    padding: 16,
    backgroundColor: "#FFFFFF",
    borderRadius: 14,
    borderWidth: 2,
    borderColor: "#F1F5F9",
  },
  statusOptionButtonSelected: {
    borderColor: "#2563EB",
    backgroundColor: "#EFF6FF",
  },
  statusOptionText: {
    fontSize: 16,
    color: "#334155",
    fontWeight: "600",
  },
  statusOptionTextSelected: {
    color: "#2563EB",
  },
  repInfoBar: {
    backgroundColor: "#EFF6FF",
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderTopWidth: 1,
    borderTopColor: "#DBEAFE",
    alignItems: "center",
    justifyContent: "center",
  },
  repInfoText: {
    fontSize: 12,
    color: "#1E40AF",
    textAlign: "center",
    fontWeight: "600",
  },
  statusOptionButtonDisabled: {
    opacity: 0.5,
    backgroundColor: "#F1F5F9",
    borderColor: "#E2E8F0",
  },
  timeWarningContainer: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: "#FFF7ED",
    padding: 12,
    borderRadius: 12,
    marginTop: 16,
    borderWidth: 1,
    borderColor: "#FFEDD5",
  },
  timeWarningText: {
    fontSize: 12,
    color: "#9A3412",
    fontWeight: "600",
    flex: 1,
  },
});

export default TimetableScreen;
