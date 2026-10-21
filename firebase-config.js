// For Firebase JS SDK v7.20.0 and later, measurementId is optional
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.5/firebase-app.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/10.12.5/firebase-auth.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyAvR3_8YbDpNvWFhQHJpznywgy6wcZRaoI",
  authDomain: "peter-church-pazhaveli.firebaseapp.com",
  projectId: "peter-church-pazhaveli",
  storageBucket: "peter-church-pazhaveli.firebasestorage.app",
  messagingSenderId: "568604551786",
  appId: "1:568604551786:web:ed659be6158b18cf673813"
};

const app = initializeApp(firebaseConfig);

export const auth = getAuth(app);
export const db = getFirestore(app);
