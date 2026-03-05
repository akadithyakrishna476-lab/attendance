# Attendance Management System - Implementation Guide

## Overview
This document explains the newly implemented attendance management system for Class Representatives (Reps) and Faculty members.

## Architecture

### Components Created

#### 1. **Utilities: `attendanceHelpers.js`**
- Location: `/utils/attendanceHelpers.js`
- Functions:
  - `fetchTimetableSlotsForDay()` - Fetches timetable slots for a specific day
  - `fetchClassStudents()` - Gets all students in a class by department and joining year
  - `submitAttendance()` - Submits attendance with status "pending"
  - `getTimeSlotsForYear()` - Returns time slots for a specific year
  - Helper functions for date/day handling

#### 2. **Rep Attendance Entry Screen: `RepAttendanceEntryScreen.js`**
- Location: `/screens/RepAttendanceEntryScreen.js`
- Features:
  - Automatic detection of:
    - Current date
    - Rep's class/year
    - Rep's department
    - Academic year
  - Displays 6 class hours for today in a grid
  - Each period shows:
    - Period number
    - Time slot
    - Subject name (from timetable)
    - Subject code
    - Assigned faculty
  - When period selected:
    - Loads full student list
    - All students default to "Present"
    - Can toggle individual students to "Absent"
  - Substitution feature:
    - Button to add substitution
    - Modal to enter substitute subject name, code, and faculty
    - Substitution only affects this attendance record
  - Submit button:
    - Shows list of corresponding faculty
    - Locks attendance after submission
    - Sets status to "pending"

#### 3. **Faculty Attendance Review Screen: `AttendanceManagementScreen.js` (Modified)**
- Location: `/screens/AttendanceManagementScreen.js`
- Features:
  - Displays all pending attendance
  - Filters to show only:
    - Where `status == 'pending'`
    - AND (subject matches faculty OR substituteFaculty matches faculty)
  - Detail view shows:
    - Subject info
    - Date and period
    - Student attendance list
    - Substitution info (if applied)
  - Actions:
    - Approve (status → "approved")
    - Decline (status → "declined")
  - After approval: attendance is locked

### Database Structure

```
attendance/
├── {department}/
│   ├── {joiningYear}/
│   │   └── sessions/
│   │       └── {docId}
│   │           ├── date: "YYYY-MM-DD"
│   │           ├── day: "Monday"
│   │           ├── periodNumber: 1
│   │           ├── periodTime: "8:30-9:30"
│   │           ├── subjectName: "String"
│   │           ├── subjectCode: "String"
│   │           ├── faculty: "String"
│   │           ├── department: "String"
│   │           ├── year: "String" (joining year)
│   │           ├── classYear: "Year 1" or similar
│   │           ├── submittedBy: "String"
│   │           ├── submittedByUid: "String"
│   │           ├── studentAttendance: {
│   │           │   "{studentUid}": {
│   │           │       "status": "present" | "absent",
│   │           │       "studentName": "String",
│   │           │       "rollNumber": "String"
│   │           │   }
│   │           ├── presentCount: Number
│   │           ├── absentCount: Number
│   │           ├── totalCount: Number
│   │           ├── attendancePercentage: "75.5"
│   │           ├── substitution: {
│   │           │   "subjectName": "String",
│   │           │   "subjectCode": "String",
│   │           │   "facultyName": "String" (optional)
│   │           │ } | null
│   │           ├── status: "pending" | "approved" | "declined"
│   │           ├── reviewedBy: "String" (after review)
│   │           ├── reviewedAt: "ISO timestamp" (after review)
│   │           ├── createdAt: "ISO timestamp"
│   │           └── lastUpdated: "ISO timestamp"
```

### App Routes

#### New Routes
- `/rep-attendance-entry` → `RepAttendanceEntryScreen`
- `/attendance-management` → `AttendanceManagementScreen` (already exists, now modified for faculty)

#### Updated Navigation
- **RepDashboard**: "Mark Attendance" button now navigates to `/rep-attendance-entry`
- **FacultyDashboard**: "Attendance" button navigates to `/attendance-management`

## Workflow

### Rep Workflow (Creating Attendance)
1. Rep logs in and goes to Dashboard
2. Clicks "Mark Attendance"
3. System auto-detects:
   - Current date & day
   - Rep's class/year/department
4. Shows 6 class hours for today
5. Rep selects a period
6. System fetches:
   - Timetable information (subject, faculty)
   - Student list for class
7. Rep can:
   - View timetabled subject info
   - Mark students as Absent (all default to Present)
   - Add a substitution if needed
8. Rep clicks "Submit to Faculty"
9. Attendance saved with status "pending"
10. Rep cannot edit after submission

### Faculty Workflow (Reviewing & Approving)
1. Faculty logs in and goes to Dashboard
2. Clicks "Attendance" module
3. System fetches all pending attendance where:
   - status == "pending"
   - Faculty is assigned to subject OR is the substitute faculty
4. Faculty sees list of pending attendance
5. Faculty clicks on attendance to view details
6. Faculty sees:
   - Student attendance list
   - Substitution info (if any)
   - Attendance percentages
7. Faculty can:
   - Approve (status → "approved")
   - Decline (status → "declined")
8. After action, attendance is locked

## Key Features

### Auto-Detection for Rep
- Current date and day of week
- Rep's assigned year/class
- Rep's department
- Rep's academic year (joining year)

### Substitution System
- Non-destructive on timetable
- Only applies to that attendance record
- Faculty can see substitution was applied
- Separate fields for faculty to accept/identify substitute

### Status Flow
```
Empty → Pending (Rep submits)
      ↗ Approved (Faculty approves)
      ↖ Declined (Faculty rejects)
```

### Restrictions Enforced
- **Rep**: Cannot edit after submission, cannot approve
- **Faculty**: Can only see/approve their subject, cannot modify approved records
- **Student Attendance**: Cannot be edited as string/manual entry - only per-student toggle

## Database Firestore Rules Required

Faculty can read attendance where:
1. They are assigned to the subject, OR
2. The substituteFaculty field matches their name

Configure in Firestore security rules to ensure proper access control.

## Testing Checklist

- [ ] Rep can see current date, class, department on attendance screen
- [ ] Time periods display (6 periods for the year)
- [ ] Clicking period loads student list
- [ ] Students default to "Present"
- [ ] Can toggle students to "Absent"
- [ ] Substitution button works and saves data
- [ ] Submission creates pending attendance record
- [ ] Attendance locked after submission (cannot edit)
- [ ] Faculty sees pending attendance in their list
- [ ] Faculty can approve attendance
- [ ] Faculty can decline attendance
- [ ] Declined attendance gets status "declined"
- [ ] Approved attendance gets status "approved"

## Known Limitations & Future Enhancements

1. **Current**: Faculty matching is simple string comparison
   - **Future**: Could use database relationships for better accuracy

2. **Current**: No bulk operations for attendance
   - **Future**: Could add batch approve/decline

3. **Current**: No edit after submission even if declined
   - **Future**: Could allow re-submission of declined attendance

4. **Current**: Student selection is based on joining year
   - **Future**: Could be more granular (semester, section)

## Integration Notes

- Uses existing timetable data structure (collectionGroup 'slots')
- Uses existing student data (students collection)
- Uses existing user data (users collection)
- No modifications to existing collections or schemas
- Attendance stored in new attendance collection structure
