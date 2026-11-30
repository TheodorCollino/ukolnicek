/** OAuth klient typu „Webová aplikace“ z Google Cloud Console. Prázdné = synchronizace vypnutá. */
export const GOOGLE_CLIENT_ID = '526067308295-4fp9jvlr2em41f1agspj0ctjg3r7ui5r.apps.googleusercontent.com'

/** ID aplikace (klienta) z registrace u Microsoftu (Entra, osobní účty). Prázdné = Outlook vypnutý. */
export const MS_CLIENT_ID = ''

/** Aplikace Hledání v poště (MailSearch), artifact na claude.ai. Vyměňuje si s Úkolníčkem úkoly přes Google Drive. */
export const MAILSEARCH_URL = 'https://claude.ai/artifact/XtgrBukHFt7ckCcASomxaL'

/** Firebase (projekt jen pro Úkolníček). Údaje z konzole Firebase, nejsou tajné: data chrání přihlášení a pravidla databáze. Null = data se synchronizují jen přes Google Drive. */
export const FIREBASE_CONFIG: { apiKey: string; authDomain: string; projectId: string; appId: string; storageBucket?: string; messagingSenderId?: string } | null = {
  apiKey: 'AIzaSyBKPoeUBSNs9SW9bISNwLCK03vpBZiv-Nc',
  authDomain: 'ukolnicek-b8157.firebaseapp.com',
  projectId: 'ukolnicek-b8157',
  storageBucket: 'ukolnicek-b8157.firebasestorage.app',
  messagingSenderId: '77971886169',
  appId: '1:77971886169:web:266653f8f22e31a7eca148',
}
