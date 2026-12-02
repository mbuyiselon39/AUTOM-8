import { initializeApp } from 'firebase/app'
import { getAuth, GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth'
import firebaseConfig from '../../../firebase-applet-config.json'

const app = initializeApp(firebaseConfig)
export const auth = getAuth(app)

const googleProvider = new GoogleAuthProvider()
googleProvider.setCustomParameters({ prompt: 'select_account' })

export async function signInWithGoogle() {
    return signInWithPopup(auth, googleProvider)
}

export async function signOutUser() {
    return signOut(auth)
}

export function subscribeToAuth(callback: (user: User | null) => void) {
    return onAuthStateChanged(auth, callback)
}
