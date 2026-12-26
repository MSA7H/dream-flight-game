import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.msa7h.dreamflight',
  appName: 'حلم الطيران',
  webDir: 'dist',
  backgroundColor: '#080b18',
  android: {
    backgroundColor: '#080b18',
    allowMixedContent: false,
    webContentsDebuggingEnabled: false,
  },
};

export default config;
