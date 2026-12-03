import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

function readPublicVersion(): string {
  try {
    const versionFile = path.resolve(process.cwd(), 'public/version.json');
    const parsed = JSON.parse(fs.readFileSync(versionFile, 'utf-8'));
    if (typeof parsed?.version === 'string' && /^\d+\.\d+\.\d+$/.test(parsed.version.trim())) {
      return parsed.version.trim();
    }
  } catch {
    // ignore missing or invalid public/version.json
  }
  return '5.1.6';
}

const APP_VERSION = readPublicVersion();

export default defineConfig({
  plugins: [react()],
  define: {
    __APP_VERSION__: JSON.stringify(APP_VERSION),
  },
  optimizeDeps: {
    exclude: ['lucide-react'],
  },
});
