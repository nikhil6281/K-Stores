import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.SriSai.app',
  appName: 'Sri Sai',
  webDir: 'dist',
  plugins: {
    // Native Google sign-in on Android; the Firebase JS SDK then signs in with the Google token.
    FirebaseAuthentication: {
      skipNativeAuth: true,
      providers: ['google.com']
    }
  }
};

export default config;
