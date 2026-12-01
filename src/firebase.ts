import { initializeApp, getApps, getApp } from 'firebase/app';
import { getFirestore } from 'firebase/firestore';

const firebaseConfig = {
  apiKey: 'AIzaSyBpOX3NXO0HsQWdEom5TUwJJznVLXGcG0E',
  authDomain: 'mathaq-production-53206.firebaseapp.com',
  projectId: 'mathaq-production-53206',
  storageBucket: 'mathaq-production-53206.firebasestorage.app',
  messagingSenderId: '1030739989876',
  appId: '1:1030739989876:web:7eab9da148d251f2e04821',
  measurementId: 'G-FMF27DERQ9',
};

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const db = getFirestore(app);
