export const VERSION = '0.7.10';
// Configuració pública del projecte Firebase (no és cap secret: la protecció són les regles de firestore.rules).
export const firebaseConfig = {
  apiKey: 'AIzaSyB8MT2zTwLhGQSXVb0P_M1Ojkxt0HUhw9g', authDomain: 'cap-de-seccio.firebaseapp.com', projectId: 'cap-de-seccio',
  storageBucket: 'cap-de-seccio.firebasestorage.app', messagingSenderId: '398711599809', appId: '1:398711599809:web:0a98b9582168386ad09a40',
};
// L'app Android serveix aquest fitxer amb «true»: aleshores tot va per la xarxa local, sense internet.
export const local = false;
// L'adreça pública de la web, per a l'enllaç que es passa des de l'app Android.
export const site = 'https://jgallenisimo.github.io/cap-de-seccio/';
