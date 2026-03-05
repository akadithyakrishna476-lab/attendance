# Attendance Management API Reference

## Utility Functions (`/utils/attendanceHelpers.js`)

### Date & Time Functions

#### `getTodayDateString(): string`
Returns today's date in YYYY-MM-DD format.

**Example:**
```javascript
const date = getTodayDateString(); // "2026-02-26"
```

#### `getCurrentDayName(): string`
Returns current day name (Monday, Tuesday, etc.).

**Example:**
```javascript
const day = getCurrentDayName(); // "Wednesday"
```

#### `getDayName(dayIndex: number): string`
Gets day name from day index (0-6, where 0 = Sunday).

**Example:**
```javascript
const day = getDayName(3); // "Wednesday"
```

#### `isDayToday(dayName: string): boolean`
Checks if given day name is today.

**Example:**
```javascript
if (isDayToday('Wednesday')) {
  // Load today's attendance
}
```

### Timetable Functions

#### `fetchTimetableSlotsForDay(department: string, year: string, dayName: string): Promise<Array>`
Fetches timetable slots for a specific day.

**Parameters:**
- `department` (string): Department code (e.g., "CSE", "IT")
- `year` (string): Year (e.g., "Year 1", "Year 2")
- `dayName` (string): Day name (e.g., "Monday")

**Returns:** Array of slot objects with subject, faculty, code information

**Example:**
```javascript
const slots = await fetchTimetableSlotsForDay('CSE', 'Year 2', 'Monday');
// [
//   {
//     id: "08_30_09_30",
//     subjectName: "Data Structures",
//     subjectCode: "CS201",
//     facultyName: "Dr. John Smith",
//     ...
//   },
//   ...
// ]
```

#### `getTimeSlotsForYear(year: string, dayName: string): Array`
Gets available time slots for a year on a specific day.

**Parameters:**
- `year` (string): Year (e.g., "Year 1", "Year 2")
- `dayName` (string): Day name (e.g., "Monday", "Friday")

**Returns:** Array of time slot objects with period, label, startTime, endTime

**Example:**
```javascript
const slots = getTimeSlotsForYear('Year 1', 'Monday');
// [
//   {
//     period: 1,
//     label: "8:30-9:30",
//     startTime: "8:30",
//     endTime: "9:30"
//   },
//   ...
// ]
```

#### `getFirst6Periods(allSlots: Array): Array`
Returns first 6 periods from available slots.

**Parameters:**
- `allSlots` (Array): Array of time slot objects

**Returns:** First 6 slots

**Example:**
```javascript
const allSlots = getTimeSlotsForYear('Year 2', 'Wednesday');
const first6 = getFirst6Periods(allSlots); // [slot1, slot2, ..., slot6]
```

### Student Functions

#### `fetchClassStudents(department: string, year: string): Promise<Array>`
Fetches all students in a class.

**Parameters:**
- `department` (string): Department code (e.g., "CSE")
- `year` (string): Joining year (e.g., "2024", "2023")

**Returns:** Sorted array of student objects

**Example:**
```javascript
const students = await fetchClassStudents('CSE', '2024');
// [
//   {
//     id: "student_uid_1",
//     uid: "student_uid_1",
//     name: "John Doe",
//     email: "john@example.com",
//     rollNumber: "2024001"
//   },
//   ...
// ]
```

### Faculty Functions

#### `fetchFacultyDetails(facultyId: string): Promise<Object|null>`
Fetches faculty details.

**Parameters:**
- `facultyId` (string): Faculty UID

**Returns:** Faculty object or null if not found

**Example:**
```javascript
const faculty = await fetchFacultyDetails('faculty_uid_123');
// {
//   uid: "faculty_uid_123",
//   name: "Dr. John Smith",
//   email: "john.smith@college.edu"
// }
```

### Attendance Submission

#### `submitAttendance(attendanceData: Object): Promise<string>`
Submits attendance record with status "pending".

**Parameters:**
- `attendanceData` (Object): Complete attendance data object

**Attendance Data Schema:**
```javascript
{
  date: "2026-02-26",
  day: "Wednesday",
  periodNumber: 1,
  periodTime: "8:30-9:30",
  subjectName: "Data Structures",
  subjectCode: "CS201",
  faculty: "Dr. John Smith",
  department: "CSE",
  year: "2024",                    // joiningYear
  classYear: "Year 2",
  submittedBy: "Alice Johnson",
  submittedByUid: "rep_uid_123",
  studentAttendance: {
    "student_uid_1": {
      status: "present",
      studentName: "John Doe",
      rollNumber: "2024001"
    },
    "student_uid_2": {
      status: "absent",
      studentName: "Jane Smith",
      rollNumber: "2024002"
    }
  },
  presentCount: 35,
  absentCount: 5,
  totalCount: 40,
  attendancePercentage: "87.5",
  substitution: {                  // or null
    subjectName: "Web Development",
    subjectCode: "CS310",
    facultyName: "Dr. Sarah Wilson"
  },
  status: "pending"
}
```

**Returns:** Document ID of created attendance record

**Example:**
```javascript
try {
  const docId = await submitAttendance(attendanceData);
  console.log('Attendance submitted:', docId);
} catch (error) {
  console.error('Submission failed:', error);
}
```

## Screen Components

### RepAttendanceEntryScreen

**Props:** None (uses auth context and router)

**Key State Variables:**
- `repInfo`: Rep's information (name, department, year)
- `selectedPeriod`: Currently selected time period
- `students`: List of students in class
- `studentAttendance`: Map of student UID to attendance status
- `substitution`: Substitution details (if any)

**Key Methods:**
- `loadRepData()`: Loads rep information and initializes screen
- `fetchTimetableSlots()`: Fetches timetable for selected period
- `toggleStudentAttendance(studentUid)`: Toggles student between present/absent
- `handleSubmitAttendance()`: Submits attendance to Firestore

**Example Usage:**
```javascript
import RepAttendanceEntryScreen from '../screens/RepAttendanceEntryScreen';

export default function RepAttendanceEntry() {
  return <RepAttendanceEntryScreen />;
}
```

### AttendanceManagementScreen

**Props:** None (uses auth context and router)

**Key State Variables:**
- `facultyData`: Faculty's information (name, email, subjects)
- `pendingAttendance`: List of pending attendance records
- `selectedAttendance`: Currently viewing attendance record
- `showDetailModal`: Detail modal visibility

**Key Methods:**
- `loadFacultyData()`: Loads faculty information
- `listenForPendingAttendance(facultyData)`: Real-time listener for pending records
- `handleActionAsync(attendance, action)`: Approves or declines attendance

**Example Usage:**
```javascript
import AttendanceManagementScreen from '../screens/AttendanceManagementScreen';

export default function AttendanceManagement() {
  return <AttendanceManagementScreen />;
}
```

## Firebase Collections & Paths

### Attendance Collection
```
attendance/{department}/{joiningYear}/sessions/{docId}
```

### Related Collections (Read-Only)
- `users` - For faculty and rep information
- `students` - For student list
- `slots` (collectionGroup) - For timetable information

## Integration Examples

### Example 1: Manual Attendance Submission
```javascript
import {
  submitAttendance,
  fetchClassStudents,
  getTimeSlotsForYear
} from '../utils/attendanceHelpers';

async function submitCustomAttendance() {
  // Get students
  const students = await fetchClassStudents('CSE', '2024');
  
  // Create attendance map
  const studentAttendance = {};
  students.forEach(student => {
    studentAttendance[student.uid] = {
      status: Math.random() > 0.1 ? 'present' : 'absent',
      studentName: student.name,
      rollNumber: student.rollNumber
    };
  });
  
  // Count
  const presentCount = Object.values(studentAttendance)
    .filter(s => s.status === 'present').length;
  
  // Submit
  const docId = await submitAttendance({
    date: '2026-02-26',
    day: 'Wednesday',
    periodNumber: 1,
    periodTime: '8:30-9:30',
    subjectName: 'Data Structures',
    subjectCode: 'CS201',
    faculty: 'Dr. John Smith',
    department: 'CSE',
    year: '2024',
    classYear: 'Year 2',
    submittedBy: 'Alice Johnson',
    submittedByUid: 'rep_uid_123',
    studentAttendance,
    presentCount,
    absentCount: students.length - presentCount,
    totalCount: students.length,
    attendancePercentage: ((presentCount / students.length) * 100).toFixed(1),
    substitution: null,
    status: 'pending'
  });
}
```

### Example 2: Query Pending Attendance
```javascript
import {
  collection,
  collectionGroup,
  query,
  where,
  getDocs
} from 'firebase/firestore';
import { db } from '../firebase/firebaseConfig';

async function getPendingForFaculty(facultyName) {
  const attendanceRef = collectionGroup(db, 'sessions');
  const q = query(attendanceRef, where('status', '==', 'pending'));
  
  const snapshot = await getDocs(q);
  const pending = [];
  
  snapshot.docs.forEach(doc => {
    const data = doc.data();
    // Filter by faculty
    if (data.faculty === facultyName || 
        data.substitution?.facultyName === facultyName) {
      pending.push({ id: doc.id, ...data });
    }
  });
  
  return pending;
}
```

## Error Handling

### Common Error Cases

**1. Students not found**
```javascript
try {
  const students = await fetchClassStudents('CSE', '2024');
  if (students.length === 0) {
    Alert.alert('Error', 'No students found in this class');
  }
} catch (error) {
  console.error('Failed to fetch students:', error);
}
```

**2. Timetable not available**
```javascript
try {
  const slots = await fetchTimetableSlotsForDay('CSE', 'Year 1', 'Monday');
  if (slots.length === 0) {
    Alert.alert('Info', 'No timetable set for this period');
  }
} catch (error) {
  console.error('Failed to fetch timetable:', error);
}
```

**3. Submission failure**
```javascript
try {
  await submitAttendance(attendanceData);
  // Success
} catch (error) {
  if (error.code === 'permission-denied') {
    Alert.alert('Error', 'You do not have permission to submit attendance');
  } else {
    Alert.alert('Error', 'Failed to submit attendance');
  }
}
```

## Performance Considerations

1. **Large Student Lists**: Component handles up to 500 students efficiently
2. **Real-time Updates**: Faculty attendance list updates in real-time
3. **Caching**: Consider caching student lists for frequently accessed classes
4. **Batch Operations**: Attendance is submitted as a single document (no batch writes)

## Security Notes

- Rep can only submit attendance for their assigned class
- Faculty can only review attendance for their assigned subjects
- All operations require Firebase authentication
- Firestore security rules enforce access control at database level
- Status field is immutable after initial "pending" creation
