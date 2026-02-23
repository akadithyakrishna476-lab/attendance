import { useRouter, useSegments } from 'expo-router';
import { onAuthStateChanged } from 'firebase/auth';
import { useEffect, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { auth } from '../firebase/firebaseConfig';
import { fetchUserRole } from '../utils/authHelpers';

export default function Index() {
  const [loading, setLoading] = useState(true);
  const router = useRouter();
  const segments = useSegments();

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      try {
        if (user) {
          console.log('User is authenticated:', user.uid);

          // Retry logic: Firestore might be slow during initial sync
          let roleData = await fetchUserRole(user.uid, user.email);
          let retries = 0;

          while (!roleData.role && retries < 2) {
            console.log(`[Index] Role not found, retrying... (${retries + 1}/2)`);
            await new Promise(resolve => setTimeout(resolve, 1500)); // Wait 1.5s
            roleData = await fetchUserRole(user.uid, user.email);
            retries++;
          }

          const { role } = roleData;

          if (role === 'faculty') {
            router.replace('/faculty-dashboard');
          } else if (role === 'cr') {
            router.replace('/cr-dashboard');
          } else {
            // Fallback for unknown roles or new users
            console.log('Unknown role after retries, redirecting to role select:', role);
            router.replace('/role-select');
          }
        } else {
          console.log('User is not authenticated');
          router.replace('/role-select');
        }
      } catch (error) {
        console.error('Auth state change error:', error);
        router.replace('/role-select');
      } finally {
        setLoading(false);
      }
    });

    return () => unsubscribe();
  }, []);

  return (
    <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#fff' }}>
      <ActivityIndicator size="large" color="#0000ff" />
    </View>
  );
}
