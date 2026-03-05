# Attendance Management System - Quick Start Guide

## 🚀 Getting Started in 5 Minutes

### Prerequisites
- ✅ App is running (Expo)
- ✅ Firebase is configured
- ✅ You have test accounts for Rep and Faculty

### Step 1: Login as Rep (Class Representative)

1. Open the app
2. Select "Class Representative" role
3. Login with Rep credentials
4. You'll see the Rep Dashboard

### Step 2: Mark Attendance

1. Tap "Mark Attendance" from the dashboard
2. Screen automatically shows:
   - ✅ Today's date (e.g., "2026-02-26")
   - ✅ Your class year (e.g., "Year 2")
   - ✅ Your department (e.g., "CSE")
   - ✅ Your joining year (e.g., "2024")
3. You'll see a grid with 6 class periods

### Step 3: Select a Period

1. Click on any period card (e.g., "Period 1 - 8:30-9:30")
2. The period card highlights in dark blue
3. Below the period grid, you see:
   - Subject name (e.g., "Data Structures")
   - Subject code (e.g., "CS201")
   - Faculty name

### Step 4: Mark Student Attendance

1. Tap "Mark Attendance" button
2. A modal opens showing:
   - Present/Absent/Total counts at top
   - List of all students in your class
3. Each student shows:
   - Student name
   - Roll number
   - Status indicator (P for Present, A for Absent)
4. Tap on any student to toggle between Present and Absent
5. Watch the counts update in real-time

### Step 5: (Optional) Add Substitution

1. In the period info section, tap "Add Substitution"
2. A modal appears with three fields:
   - Substitute subject name
   - Subject code
   - Substitute faculty name (optional)
3. Enter the information
4. Tap "Apply"
5. You'll see a yellow "Substitution Applied" badge

### Step 6: Submit to Faculty

1. In the student list modal, review the counts
2. Tap "Submit to Faculty" button
3. Wait for success notification
4. The attendance is locked - you cannot edit it anymore

### ✅ Rep Workflow Complete!

---

## 🎓 Faculty Review Workflow (5 minutes)

### Step 1: Login as Faculty

1. Open the app
2. Select "Faculty" role
3. Login with Faculty credentials
4. You'll see the Faculty Dashboard

### Step 2: View Pending Attendance

1. Tap "Attendance" from the dashboard
2. You'll see a list of pending attendance:
   - Only attendance related to your subjects appears
   - Sorted by most recent first
3. Each card shows:
   - Subject name
   - Period time
   - Present/Absent counts
   - Attendance percentage

### Step 3: Review Attendance Details

1. Tap on any attendance card
2. A detail modal opens showing:
   - Subject information
   - Date and period
   - Student attendance list with P/A status
   - Substitution info (if applied)
   - Attendance percentage

### Step 4: Approve or Decline

**To Approve:**
1. Review the attendance details
2. Tap the green "Approve" button
3. Status changes to "approved"
4. Record is locked

**To Decline:**
1. Review the attendance details
2. Tap the red "Decline" button
3. Status changes to "declined"
4. Rep can see this and resubmit

### ✅ Faculty Workflow Complete!

---

## 🧪 Quick Testing Scenarios

### Scenario 1: Full Happy Path
```
Rep submits attendance → Faculty approves → Done ✅
```
**Time:** ~10 minutes

**Steps:**
1. Rep marks 35 students present, 5 absent
2. Rep adds substitution for lab session
3. Rep submits
4. Faculty sees pending record
5. Faculty reviews and approves

**Check:**
- Attendance percentages are correct
- Counts are accurate
- Substitution shows in faculty view
- Status updates to "approved"

### Scenario 2: Decline and Resubmit
```
Rep submits → Faculty declines → Rep resubmits → Faculty approves ✅
```
**Time:** ~15 minutes

**Steps:**
1. Rep submits attendance
2. Faculty views and clicks "Decline"
3. Rep goes back to dashboard
4. Rep marks new attendance for same period
5. Rep submits again
6. Faculty sees new record
7. Faculty approves

**Check:**
- Two separate records created with different times
- Faculty sees declined status on first record
- Can approve second record

### Scenario 3: Substitution Tracking
```
Rep marks attendance with substitute subject → Faculty sees substitution ✅
```
**Time:** ~8 minutes

**Steps:**
1. Rep marks attendance
2. Rep adds substitution:
   - "Web Development Lab" / "CS310" / "Dr. Sarah Wilson"
3. Rep submits
4. Faculty reviews
5. Faculty sees yellow "Substitution Applied" badge
6. Faculty sees substitute subject in details

**Check:**
- Substitution shows in attendance list
- Original timetable is unchanged (verify in Timetable view)
- Faculty knows who will be taking the class

---

## 🔍 Data Verification

### Check Firestore Data

After submitting attendance, verify in Firebase Console:

1. Go to Firebase Console
2. Navigate to Firestore Database
3. Look for `attendance` collection
4. Path: `attendance → {department} → {joiningYear} → sessions → {docId}`

**Expected document structure:**
```javascript
{
  date: "2026-02-26",
  status: "pending",  // or "approved"/"declined"
  subjectName: "Data Structures",
  submittedBy: "Rep Name",
  presentCount: 35,
  absentCount: 5,
  studentAttendance: { /* 40 student records */ }
}
```

---

## ⚡ Common Issues & Quick Fixes

### Issue: Students don't appear
**Fix:** Check Firestore has students collection with `departmentCode` and `joiningYear` fields

### Issue: Status doesn't change after approve
**Fix:** Refresh the list or reopen the modal

### Issue: Can't select period
**Fix:** Make sure timetable has data for today in your department/year

### Issue: Substitution not saving
**Fix:** Ensure subject name is not empty, then tap "Apply"

### Issue: Faculty sees no pending attendance
**Fix:** Check that faculty name matches exactly (case-sensitive)

---

## 📊 Understanding the Data

### Student Attendance Map
Each submission includes a map of all students:
```javascript
studentAttendance: {
  "student_uid_123": {
    status: "present",
    studentName: "John Doe",
    rollNumber: "2024001"
  },
  "student_uid_456": {
    status: "absent",
    studentName: "Jane Smith",
    rollNumber: "2024002"
  }
}
```

### Calculating Percentages
- **Formula:** (presentCount / totalCount) × 100
- **Example:** (35 / 40) × 100 = 87.5%

### Status Workflow
```
Created with "pending"
    ↓
[Faculty Reviews]
    ↙           ↘
"approved"    "declined"
(Locked)      (Can resubmit)
```

---

## 🎯 Key Features to Test

- [x] Auto-detection of current date, class, department
- [x] Time period grid shows correct 6 periods
- [x] Student list loads and defaults to "Present"
- [x] Can toggle students between Present/Absent
- [x] Counts update correctly
- [x] Substitution modal works
- [x] Attendance submits without errors
- [x] Rep cannot edit after submission
- [x] Faculty sees only their pending attendance
- [x] Faculty can approve/decline
- [x] Status updates correctly

---

## 💡 Pro Tips

1. **Use Different Accounts**: Log out and log in as different user to simulate real workflow
2. **Check Timestamps**: Submission time is tracked in Firestore
3. **Monitor Console**: Check browser/app console for any errors
4. **Test Edge Cases**: Try with 1 student, then 200 students
5. **Verify Security**: Faculty should not be able to see other faculty's attendance

---

## 📱 Mobile vs Web Differences

The app is optimized for mobile-first design:
- Touch-friendly buttons and spacing
- Modals for detailed views
- Pull-to-refresh for real-time updates
- Responsive typography

---

## 🎓 Troubleshooting Commands

If you need to debug:

```javascript
// Check Rep data
console.log('Rep Info:', repInfo);

// Check loaded students
console.log('Students:', students);

// Check attendance submission
console.log('Attendance Data:', attendanceData);

// Check Firestore path
console.log('Database Path:', `attendance/${department}/${year}/sessions`);
```

---

## ✨ Next Steps After Testing

1. **Deploy to Staging**: Push app to test devices
2. **Collect Feedback**: Ask Reps and Faculty for feedback
3. **Optimize Performance**: Monitor for slow loads with large datasets
4. **Add Analytics**: Integrate Firebase Analytics
5. **Schedule Training**: Train all users on the new system

---

## ❓ Quick Help

**Q: Can Rep edit after submission?**
A: No, attendance is locked immediately after submission.

**Q: Can Faculty modify submitted attendance?**
A: No, Faculty can only approve or decline, not edit the records.

**Q: Does substitution change the timetable?**
A: No, substitution only affects that attendance record, not the master timetable.

**Q: How long does approval take?**
A: Immediate if Faculty is available; status updates in real-time.

**Q: Can attendance be deleted?**
A: Not in current implementation; invalid records should be declined and resubmitted.

---

**Ready to test? Start with Step 1 above! 🚀**
