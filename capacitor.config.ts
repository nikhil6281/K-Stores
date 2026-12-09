import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.SriSai.app',
  appName: 'Sri Sai',
  webDir: 'dist',
  android: {
    // Release builds: no WebView debugging; the page's own logs stay off the phone's log.
    webContentsDebuggingEnabled: false,
    loggingBehavior: 'debug'
  },
  plugins: {
    // Status bar and gesture bar: dark icons on the store's white header; the page pads itself
    // with env(safe-area-inset-*) on Android 15+ edge-to-edge screens.
    SystemBars: { style: 'LIGHT', insetsHandling: 'css' },
    // Native Google sign-in on Android; the Firebase JS SDK then signs in with the Google token.
    FirebaseAuthentication: {
      skipNativeAuth: true,
      providers: ['google.com']
    }
  }
};

export default config;
