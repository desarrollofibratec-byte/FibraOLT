import type { CapacitorConfig } from '@capacitor/cli'

const config: CapacitorConfig = {
  appId: 'com.szfibersystem.fsmk',
  appName: 'fosmikro',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
  },
  android: {
    allowMixedContent: true, // permite HTTP en la red local del ISP (MikroTik, OLT)
  },
}

export default config
