import Constants from 'expo-constants';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { auth, db } from '../firebase/firebaseConfig';

// Check if running in Expo Go
const isExpoGo = Constants.appOwnership === 'expo';

let notificationModule = null;

// Suppress Expo Go push notification warnings
if (isExpoGo) {
  const originalError = console.error;
  console.error = (...args) => {
    const message = args[0]?.toString() || '';
    if (message.includes('expo-notifications') && message.includes('Expo Go')) return;
    originalError(...args);
  };

  import('expo-notifications').then(module => {
    notificationModule = module;
    setTimeout(() => { console.error = originalError; }, 1000);
  });
} else {
  import('expo-notifications').then(module => {
    notificationModule = module;
  });
}

// Wait for module to load
const getNotifications = async () => {
  if (notificationModule) return notificationModule;
  for (let i = 0; i < 30; i++) {
    await new Promise(resolve => setTimeout(resolve, 100));
    if (notificationModule) return notificationModule;
  }
  notificationModule = await import('expo-notifications');
  return notificationModule;
};

export const setupNotificationHandler = async () => {
  const Notifications = await getNotifications();
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowAlert: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    }),
  });
};

export const requestPermissionsAsync = async () => {
  const Notifications = await getNotifications();
  return Notifications.requestPermissionsAsync();
};

export const cancelAllScheduledNotificationsAsync = async () => {
  const Notifications = await getNotifications();
  return Notifications.cancelAllScheduledNotificationsAsync();
};

export const scheduleNotificationAsync = async (config) => {
  const Notifications = await getNotifications();
  return Notifications.scheduleNotificationAsync(config);
};

export const getSchedulableTriggerInputTypes = async () => {
  const Notifications = await getNotifications();
  return Notifications.SchedulableTriggerInputTypes;
};

/**
 * Records a class period notification to Firestore so it appears in the bell icon list.
 * Uses a deterministic ID to avoid duplicates.
 */
export const recordPeriodNotification = async (data) => {
  if (!auth.currentUser || !data.slotId) return;
  try {
    const today = new Date().toISOString().split('T')[0];
    const notificationId = `warning_${auth.currentUser.uid}_${today}_${data.slotId}`;

    const notificationData = {
      title: 'Upcoming Period',
      body: `${data.subjectName} | ${data.year} ${data.department}\nTime: ${data.startTime} - ${data.endTime || 'N/A'}`,
      timestamp: serverTimestamp(),
      read: false,
      recipientUid: auth.currentUser.uid,
      recipientRole: 'faculty',
      type: 'timetable_warning',
      data: {
        subjectName: data.subjectName,
        year: data.year,
        department: data.department,
        startTime: data.startTime,
        endTime: data.endTime,
        day: data.day,
        slotId: data.slotId
      }
    };

    const docRef = doc(db, 'notifications', notificationId);
    await setDoc(docRef, notificationData, { merge: true });
    // console.log(`[NotificationHelper] Recorded warning: ${notificationId}`);
  } catch (error) {
    console.error('[NotificationHelper] Error recording notification:', error);
  }
};

export const addNotificationReceivedListener = async (handler) => {
  const Notifications = await getNotifications();
  return Notifications.addNotificationReceivedListener(handler);
};

export const addNotificationResponseReceivedListener = async (handler) => {
  const Notifications = await getNotifications();
  return Notifications.addNotificationResponseReceivedListener(handler);
};
