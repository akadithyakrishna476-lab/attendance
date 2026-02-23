import AsyncStorage from '@react-native-async-storage/async-storage';
import { doc, getDoc } from 'firebase/firestore';
import { db } from '../firebase/firebaseConfig';

const CACHE_PREFIX = '@fs_cache_';
const DEFAULT_TTL = 3600 * 1000; // 1 hour

/**
 * Lightweight Firestore Cache Wrapper
 * Implements "stale-while-revalidate" pattern
 */
const firestoreCache = {
    getDocCached: async (collectionName, docId, callback, logTag = 'Cache', ttl = DEFAULT_TTL) => {
        const cacheKey = `${CACHE_PREFIX}${collectionName}_${docId}`;

        try {
            // 1. Try Cache
            const cachedData = await AsyncStorage.getItem(cacheKey);
            let dataFound = false;

            if (cachedData) {
                try {
                    const parsed = JSON.parse(cachedData);
                    const now = Date.now();
                    if (parsed.data) {
                        callback(parsed.data);
                        dataFound = true;

                        if (now < parsed.expiresAt) {
                            console.log(`[${logTag}] Serving fresh cache for ${collectionName}/${docId}`);
                            return; // Cache is still fresh
                        }
                        console.log(`[${logTag}] Serving stale cache for ${collectionName}/${docId}, revalidating...`);
                    }
                } catch (e) {
                    console.warn(`[${logTag}] Corrupt cache for ${collectionName}/${docId}`);
                }
            }

            // 2. Fetch/Revalidate
            const docRef = doc(db, collectionName, docId);
            const snap = await getDoc(docRef);

            if (snap.exists()) {
                const data = snap.data();
                await AsyncStorage.setItem(cacheKey, JSON.stringify({
                    data,
                    expiresAt: Date.now() + ttl
                }));
                callback(data);
            } else if (!dataFound) {
                console.warn(`[${logTag}] Document ${collectionName}/${docId} does not exist`);
            }
        } catch (err) {
            console.error(`[${logTag}] Error in cache wrapper:`, err);
            // Fallback
            try {
                const docRef = doc(db, collectionName, docId);
                const snap = await getDoc(docRef);
                if (snap.exists()) callback(snap.data());
            } catch (e) { }
        }
    },

    clearCache: async (collectionName, docId) => {
        const cacheKey = `${CACHE_PREFIX}${collectionName}_${docId}`;
        await AsyncStorage.removeItem(cacheKey);
    }
};

export default firestoreCache;
