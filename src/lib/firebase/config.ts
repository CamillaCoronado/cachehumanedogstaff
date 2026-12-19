import { browser } from '$app/environment';
import { initializeApp, getApp, getApps, type FirebaseApp } from 'firebase/app';
import { getAuth, type Auth } from 'firebase/auth';
import { initializeFirestore, persistentLocalCache, persistentMultipleTabManager, type Firestore } from 'firebase/firestore';
import { getStorage, type FirebaseStorage } from 'firebase/storage';
import { env } from '$env/dynamic/public';

function normalizeHostLikeValue(value: string) {
	return value.replace(/^https?:\/\//, '').replace(/\/+$/, '');
}

function normalizeStorageBucket(value: string) {
	return normalizeHostLikeValue(value).replace(/^gs:\/\//, '');
}

// Sites whose /__/auth/* and /__/firebase/* paths are forwarded to Firebase (see
// vercel.json). On these, Google sign-in runs on the site's own address. With the
// default firebaseapp.com address, browsers that keep each site's storage separate
// (Safari, Firefox, newer Chrome) lose the result of a full-page sign-in, so the
// page comes back to the sign-in screen as if nothing happened. The forwarding must
// exist and the site's /__/auth/handler must be an allowed redirect address on the
// Google sign-in client before a host goes in this list.
const SAME_SITE_AUTH_HOSTS = ['cachehumanesociety.vercel.app'];

function resolveAuthDomain() {
	if (browser && SAME_SITE_AUTH_HOSTS.includes(window.location.hostname)) {
		return window.location.host;
	}
	return normalizeHostLikeValue(
		env.PUBLIC_FIREBASE_AUTH_DOMAIN ?? 'cachehumane-dogmanagement.firebaseapp.com'
	);
}

const firebaseConfig = {
	apiKey: env.PUBLIC_FIREBASE_API_KEY ?? 'AIzaSyBYBJpvxuZ1XZjym7cu_nWG2SR-e-lmAZM',
	authDomain: resolveAuthDomain(),
	projectId: env.PUBLIC_FIREBASE_PROJECT_ID ?? 'cachehumane-dogmanagement',
	storageBucket: normalizeStorageBucket(
		env.PUBLIC_FIREBASE_STORAGE_BUCKET ?? 'cachehumane-dogmanagement.firebasestorage.app'
	),
	messagingSenderId: env.PUBLIC_FIREBASE_MESSAGING_SENDER_ID ?? '914757695461',
	appId: env.PUBLIC_FIREBASE_APP_ID ?? '1:914757695461:web:54e5af021b78413133210c'
};

const firebaseEnabled =
	!!firebaseConfig.apiKey &&
	!!firebaseConfig.authDomain &&
	!!firebaseConfig.projectId &&
	!!firebaseConfig.storageBucket &&
	!!firebaseConfig.messagingSenderId &&
	!!firebaseConfig.appId;

let firebaseApp: FirebaseApp | null = null;
let auth: Auth | null = null;
let db: Firestore | null = null;
let storage: FirebaseStorage | null = null;

if (browser && firebaseEnabled) {
	firebaseApp = getApps().length ? getApp() : initializeApp(firebaseConfig);
	auth = getAuth(firebaseApp);
	db = initializeFirestore(firebaseApp, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });
	storage = getStorage(firebaseApp);
}

export { firebaseApp, auth, db, storage, firebaseEnabled };
