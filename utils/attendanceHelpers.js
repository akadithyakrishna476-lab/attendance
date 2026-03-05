import {
  addDoc,
  collection,
  collectionGroup,
  doc,
  getDocs,
  query,
  serverTimestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db } from '../firebase/firebaseConfig';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/**
 * Get the display name for a day of the week
 */
export const getDayName = (dayIndex) => {
  return DAYS[dayIndex];
};

/**
 * Get today's date as YYYY-MM-DD string
 */
export const getTodayDateString = () => {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

/**
 * Get current day name (Monday, Tuesday, etc.)
 */
export const getCurrentDayName = () => {
  return DAYS[new Date().getDay()];
};

/**
 * Fetch timetable slots for a specific day
 * @param {string} department - Department code (e.g., "CSE", "IT")
 * @param {string} year - Year (e.g., "Year 1", "Year 2")
 * @param {string} dayName - Day name (e.g., "Monday", "Tuesday")
 * @returns {Promise<Array>} Array of slot objects with subject, faculty, code, etc.
 */
export const fetchTimetableSlotsForDay = async (department, year, dayName) => {
  try {
    const slotsGroupRef = collectionGroup(db, 'slots');
    const q = query(
      slotsGroupRef,
      where('department', '==', department),
      where('year', '==', year),
      where('day', '==', dayName)
    );

    const snapshot = await getDocs(q);
    const slots = [];

    snapshot.docs.forEach((doc) => {
      const data = doc.data();
      slots.push({
        id: doc.id,
        ...data,
        slotId: doc.id,
      });
    });

    // Sort by start time (simplified - assumes data is in correct order)
    return slots;
  } catch (error) {
    console.error('Error fetching timetable slots:', error);
    return [];
  }
};

/**
 * Fetch all students in a class
 * @param {string} department - Department code
 * @param {string} year - Year student joined (e.g., "2024", "2023")
 * @returns {Promise<Array>} Array of student objects
 */
export const fetchClassStudents = async (department, year) => {
  try {
    // Try to fetch from students collection based on department and joining year
    const studentsRef = collection(db, 'students');
    const q = query(
      studentsRef,
      where('departmentCode', '==', department),
      where('joiningYear', '==', year)
    );

    const snapshot = await getDocs(q);
    const students = [];

    snapshot.docs.forEach((doc) => {
      const data = doc.data();
      students.push({
        id: doc.id,
        uid: doc.id,
        name: data.name || data.studentName || '',
        email: data.email || '',
        rollNumber: data.rollNumber || data.rollNo || '',
        ...data,
      });
    });

    return students.sort((a, b) => (a.rollNumber || '').localeCompare(b.rollNumber || ''));
  } catch (error) {
    console.error('Error fetching class students:', error);
    return [];
  }
};

/**
 * Fetch faculty details
 * @param {string} facultyId - Faculty UID
 * @returns {Promise<Object|null>} Faculty data or null
 */
export const fetchFacultyDetails = async (facultyId) => {
  try {
    const usersRef = collection(db, 'users');
    const q = query(usersRef, where('uid', '==', facultyId));
    const snapshot = await getDocs(q);

    if (!snapshot.empty) {
      const data = snapshot.docs[0].data();
      return {
        uid: facultyId,
        name: data.name || data.facultyName || '',
        email: data.email || '',
        ...data,
      };
    }
    return null;
  } catch (error) {
    console.error('Error fetching faculty details:', error);
    return null;
  }
};

/**
 * Submit attendance for a period
 * @param {Object} attendanceData - Attendance data to submit
 * @returns {Promise<string>} Document ID of created attendance record
 */
export const submitAttendance = async (attendanceData) => {
  try {
    const attendanceRef = collection(db, 'attendance');

    const payload = {
      ...attendanceData,
      status: 'pending',
      submittedAt: serverTimestamp(),
      createdAt: serverTimestamp(),
    };

    const docRef = await addDoc(attendanceRef, payload);
    return docRef.id;
  } catch (error) {
    console.error('Error submitting attendance:', error);
    throw error;
  }
};

/**
 * Check if a day is today
 * @param {string} dayName - Day name (e.g., "Monday")
 * @returns {boolean}
 */
export const isDayToday = (dayName) => {
  return dayName === getCurrentDayName();
};

/**
 * Try to resolve a faculty UID by exact name match.
 * Returns null if not found.
 */
export const fetchFacultyIdByName = async (name) => {
  if (!name) return null;
  try {
    const usersRef = collection(db, 'users');
    const q = query(usersRef, where('name', '==', name));
    const snap = await getDocs(q);
    if (!snap.empty) {
      return snap.docs[0].id;
    }
  } catch (e) {
    console.error('Error fetching faculty ID by name:', e);
  }
  return null;
};

/**
 * Get time slots for a specific year
 * @param {string} year - Year (e.g., "Year 1", "Year 2")
 * @param {string} dayName - Day name (e.g., "Monday", "Friday")
 * @returns {Array} Array of time slot objects
 */
export const getTimeSlotsForYear = (year, dayName) => {
  const YEAR1_WEEKDAY_SLOTS = [
    { period: 1, label: '8:30-9:30', startTime: '8:30', endTime: '9:30' },
    { period: 2, label: '9:30-10:30', startTime: '9:30', endTime: '10:30' },
    { period: 3, label: '10:30-11:30', startTime: '10:30', endTime: '11:30' },
    { period: 4, label: '11:30-12:30', startTime: '11:30', endTime: '12:30' },
    { period: 5, label: '12:30-1:30', startTime: '12:30', endTime: '1:30' },
    { period: 6, label: '1:30-2:30', startTime: '1:30', endTime: '2:30' },
    { period: 7, label: '2:30-3:30', startTime: '2:30', endTime: '3:30' },
    { period: 8, label: '3:30-4:30', startTime: '3:30', endTime: '4:30' },
  ];

  const YEAR1_FRIDAY_SLOTS = [
    { period: 1, label: '8:30-9:30', startTime: '8:30', endTime: '9:30' },
    { period: 2, label: '9:30-10:25', startTime: '9:30', endTime: '10:25' },
    { period: 3, label: '10:25-11:20', startTime: '10:25', endTime: '11:20' },
    { period: 4, label: '11:20-12:15', startTime: '11:20', endTime: '12:15' },
    { period: 5, label: '12:15-2:00', startTime: '12:15', endTime: '2:00' },
    { period: 6, label: '2:00-2:50', startTime: '2:00', endTime: '2:50' },
    { period: 7, label: '2:50-3:40', startTime: '2:50', endTime: '3:40' },
    { period: 8, label: '3:40-4:30', startTime: '3:40', endTime: '4:30' },
  ];

  const YEAR24_WEEKDAY_SLOTS = [
    { period: 1, label: '9:30-10:30', startTime: '9:30', endTime: '10:30' },
    { period: 2, label: '10:30-11:30', startTime: '10:30', endTime: '11:30' },
    { period: 3, label: '11:30-12:30', startTime: '11:30', endTime: '12:30' },
    { period: 4, label: '12:30-1:30', startTime: '12:30', endTime: '1:30' },
    { period: 5, label: '1:30-2:30', startTime: '1:30', endTime: '2:30' },
    { period: 6, label: '2:30-3:30', startTime: '2:30', endTime: '3:30' },
    { period: 7, label: '3:30-4:30', startTime: '3:30', endTime: '4:30' },
  ];

  const YEAR24_FRIDAY_SLOTS = [
    { period: 1, label: '9:30-10:25', startTime: '9:30', endTime: '10:25' },
    { period: 2, label: '10:25-11:20', startTime: '10:25', endTime: '11:20' },
    { period: 3, label: '11:20-12:15', startTime: '11:20', endTime: '12:15' },
    { period: 4, label: '12:15-2:00', startTime: '12:15', endTime: '2:00' },
    { period: 5, label: '2:00-2:50', startTime: '2:00', endTime: '2:50' },
    { period: 6, label: '2:50-3:40', startTime: '2:50', endTime: '3:40' },
    { period: 7, label: '3:40-4:30', startTime: '3:40', endTime: '4:30' },
  ];

  const isYear1 = year === 'Year 1';
  const isFriday = dayName === 'Friday';

  if (isFriday) {
    return isYear1 ? YEAR1_FRIDAY_SLOTS : YEAR24_FRIDAY_SLOTS;
  }
  return isYear1 ? YEAR1_WEEKDAY_SLOTS : YEAR24_WEEKDAY_SLOTS;
};

/**
 * Get first 6 periods from available time slots
 * @param {Array} allSlots - All available slots
 * @returns {Array} First 6 periods
 */
export const getFirst6Periods = (allSlots) => {
  return allSlots.slice(0, 6);
};
/**
 * Check if attendance for this class period already exists
 * Prevents duplicate attendance for same date + period + class
 * @param {string} date - Attendance date (YYYY-MM-DD)
 * @param {number} periodNumber - Period number
 * @param {string} subjectCode - Subject code
 * @param {string} department - Department code
 * @param {string} year - Joining year
 * @returns {Promise<Object|null>} Existing attendance record or null
 */
export const checkDuplicateAttendance = async (date, periodNumber, subjectCode, department, yearId) => {
  try {
    if (!department || !yearId) return null;
    const attendanceRef = collection(db, 'departments', department, 'years', yearId, 'attendance');
    const q = query(
      attendanceRef,
      where('date', '==', date),
      where('periodNumber', '==', periodNumber),
      where('subjectCode', '==', subjectCode)
    );

    const snapshot = await getDocs(q);

    if (!snapshot.empty) {
      const doc = snapshot.docs[0];
      return {
        id: doc.id,
        ...doc.data(),
      };
    }

    return null;
  } catch (error) {
    console.error('Error checking duplicate attendance:', error);
    return null;
  }
};

/**
 * Fetch list of faculties for a department
 * @param {string} departmentCode - Department code
 * @returns {Promise<Array>} Array of faculty objects
 */
export const fetchDepartmentFaculties = async (departmentCode) => {
  try {
    const usersRef = collection(db, 'users');
    const q = query(
      usersRef,
      where('departmentCode', '==', departmentCode),
      where('role', '==', 'faculty')
    );

    const snapshot = await getDocs(q);
    const faculties = [];

    snapshot.docs.forEach((doc) => {
      const data = doc.data();
      faculties.push({
        id: doc.id,
        name: data.name || data.facultyName || '',
        email: data.email || '',
        subjects: data.subjects || [],
      });
    });

    // Sort by name
    return faculties.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  } catch (error) {
    console.error('Error fetching department faculties:', error);
    return [];
  }
};

/**
 * Fetch all faculties in the system (for academic year filtering)
 * @param {string} academicYear - Academic year
 * @returns {Promise<Array>} Array of faculty objects
 */
export const fetchFacultiesForAcademicYear = async (academicYear) => {
  try {
    const usersRef = collection(db, 'users');
    const q = query(usersRef, where('role', '==', 'faculty'));

    const snapshot = await getDocs(q);
    const faculties = [];

    snapshot.docs.forEach((doc) => {
      const data = doc.data();
      faculties.push({
        id: doc.id,
        name: data.name || data.facultyName || '',
        email: data.email || '',
        department: data.departmentCode || data.department || '',
        subjects: data.subjects || [],
      });
    });

    // Sort by name
    return faculties.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  } catch (error) {
    console.error('Error fetching faculties for academic year:', error);
    return [];
  }
};

/**
 * Get attendance counts and statistics
 * @param {Object} studentAttendance - Student attendance map
 * @returns {Object} Statistics object with counts and percentage
 */
export const getAttendanceStats = (studentAttendance) => {
  const presentCount = Object.values(studentAttendance || {}).filter(
    (s) => s.status === 'present'
  ).length;
  const absentCount = Object.values(studentAttendance || {}).filter(
    (s) => s.status === 'absent'
  ).length;
  const totalCount = presentCount + absentCount;
  const percentage = totalCount > 0 ? ((presentCount / totalCount) * 100).toFixed(1) : '0';

  return {
    presentCount,
    absentCount,
    totalCount,
    percentage,
  };
};

/**
 * Format date string for display
 * @param {string} dateStr - Date in YYYY-MM-DD format
 * @returns {string} Formatted date string
 */
export const formatDate = (dateStr) => {
  if (!dateStr) return '';
  try {
    const [year, month, day] = dateStr.split('-');
    const date = new Date(year, parseInt(month) - 1, day);
    return date.toLocaleDateString('en-US', {
      weekday: 'short',
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  } catch (e) {
    return dateStr;
  }
};

/**
 * Update existing attendance record (used for resubmitting rejected attendance)
 * @param {string} docId - Existing document ID
 * @param {Object} attendanceData - Updated attendance data
 */
export const updateAttendance = async (docId, attendanceData) => {
  try {
    const docRef = doc(db, 'attendance', docId);
    const payload = {
      ...attendanceData,
      status: 'pending', // Reset status to pending on resubmission
      submittedAt: serverTimestamp(), // Refresh submittedAt for faculty view
      updatedAt: serverTimestamp(),
    };
    await updateDoc(docRef, payload);
    return true;
  } catch (error) {
    console.error('Error updating attendance:', error);
    throw error;
  }
};

/**
 * Extract roll numbers of absent students from attendance array
 * @param {Array} studentAttendance - Array of student attendance objects
 * @returns {string} Comma-separated roll numbers
 */
export const getAbsentRollNumbers = (studentAttendance) => {
  if (!Array.isArray(studentAttendance)) return 'None';
  const absentees = studentAttendance
    .filter((s) => s.status === 'absent')
    .map((s) => s.rollNumber || '??');
  return absentees.length > 0 ? absentees.join(', ') : 'None';
};