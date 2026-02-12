import { collectionGroup, onSnapshot, query, where } from 'firebase/firestore';
import { db } from '../firebase/firebaseConfig';
import {
    cancelAllScheduledNotificationsAsync,
    recordPeriodNotification,
    requestPermissionsAsync,
    scheduleNotificationAsync
} from './notificationHelper';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];

let notificationListener = null;

/**
 * Robustly converts a time string into hours and minutes.
 */
const parseTime = (timeStr) => {
    if (!timeStr) return null;
    try {
        const cleanStr = timeStr.toString().trim().toUpperCase();
        const [time, modifier] = cleanStr.split(/\s+/);
        let [hours, minutes] = time.split(':').map(Number);
        if (isNaN(hours)) return null;
        if (isNaN(minutes)) minutes = 0;
        if (modifier === 'PM' && hours < 12) hours += 12;
        if (modifier === 'AM' && hours === 12) hours = 0;
        if (!modifier && hours >= 1 && hours <= 7) hours += 12;
        return { hours, minutes };
    } catch (e) {
        return null;
    }
};

/**
 * Schedules notifications for future classes (next 4 weeks).
 */
export const scheduleFacultyNotifications = async (timetableData, facultyId) => {
    if (!facultyId || !timetableData) return;
    try {
        // console.log(`[NotificationService] Scheduling for Faculty: ${facultyId}`);
        await cancelAllScheduledNotificationsAsync();
        const { status } = await requestPermissionsAsync();
        if (status !== 'granted') return;

        const weeksToSchedule = 4;
        const slots = Object.values(timetableData);
        for (const entry of slots) {
            if (entry.facultyId === facultyId && entry.classStatus !== 'FREE') {
                const dayIndex = WEEKDAYS.indexOf(entry.day) + 1;
                if (dayIndex === 0) continue;
                const time = parseTime(entry.startTime);
                if (!time) continue;

                for (let week = 0; week < weeksToSchedule; week++) {
                    const now = new Date();
                    let daysToAdd = dayIndex - now.getDay();
                    if (daysToAdd < 0) daysToAdd += 7;
                    if (daysToAdd === 0) {
                        const classTime = new Date();
                        classTime.setHours(time.hours, time.minutes - 5, 0, 0);
                        if (now >= classTime) daysToAdd = 7;
                    }
                    daysToAdd += (week * 7);
                    const targetDate = new Date();
                    targetDate.setDate(now.getDate() + daysToAdd);
                    targetDate.setHours(time.hours, time.minutes - 5, 0, 0);
                    const triggerSeconds = Math.floor((targetDate.getTime() - Date.now()) / 1000);
                    if (triggerSeconds > 0) {
                        await scheduleNotificationAsync({
                            content: {
                                title: 'Upcoming Period',
                                body: `${entry.subjectName} class for ${entry.year} ${entry.department} starts in 5 minutes at ${entry.startTime}!`,
                                data: { ...entry },
                                sound: true,
                            },
                            trigger: { type: 'timeInterval', seconds: triggerSeconds },
                        });
                    }
                }
            }
        }
    } catch (error) {
        // console.error('[NotificationService] Error scheduling notifications:', error);
    }
};

/**
 * Retroactively records notifications for classes that passed today.
 * IMPORTANT: This should be called SPARINGLY (e.g., once on app load) to avoid Firestore loops.
 */
export const syncMissedNotifications = async (timetableData, facultyId) => {
    if (!facultyId || !timetableData) return;
    try {
        const now = new Date();
        const currentDayName = DAYS[now.getDay()];
        const currentTotalMinutes = (now.getHours() * 60) + now.getMinutes();

        const slots = Object.values(timetableData);
        for (const entry of slots) {
            // Only today, only own classes, and not cancelled
            if (entry.day === currentDayName && entry.facultyId === facultyId && entry.classStatus !== 'FREE') {
                const time = parseTime(entry.startTime);
                if (!time) continue;
                // If warning time (5 mins before) has already passed
                if (currentTotalMinutes >= (time.hours * 60) + time.minutes - 5) {
                    await recordPeriodNotification(entry);
                }
            }
        }
    } catch (error) {
        console.error('[NotificationService] Error syncing missed notifications:', error);
    }
};

/**
 * Starts a real-time listener for FUTURE scheduling changes.
 * DECOUPLED from syncMissedNotifications to prevent write loops.
 */
export const startFacultyNotificationListener = (facultyId) => {
    if (!facultyId) return null;
    if (notificationListener) notificationListener();

    console.log(`[NotificationService] Starting listener for Faculty: ${facultyId}`);
    try {
        const slotsGroupRef = collectionGroup(db, 'slots');
        const q = query(slotsGroupRef, where('facultyId', '==', facultyId));
        notificationListener = onSnapshot(q, (snapshot) => {
            const facultyTimetable = {};
            snapshot.docs.forEach(doc => {
                const data = doc.data();
                const pathParts = doc.ref.path.split('/');
                const day = data.day || pathParts[3];
                facultyTimetable[`${day}-${doc.id}`] = {
                    ...data,
                    day,
                    slotId: doc.id,
                    year: data.year || pathParts[2],
                    department: data.department || pathParts[1]
                };
            });
            // ONLY schedule future local notifications
            scheduleFacultyNotifications(facultyTimetable, facultyId);
        });
        return notificationListener;
    } catch (error) {
        console.error('[NotificationService] Error starting listener:', error);
        return null;
    }
};

export const stopFacultyNotificationListener = () => {
    if (notificationListener) {
        notificationListener();
        notificationListener = null;
    }
};
