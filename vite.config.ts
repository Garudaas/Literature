import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

function resolveBaseVersion(): string {
  try {
    const versionFile = path.resolve(process.cwd(), 'public/version.json');
    const parsed = JSON.parse(fs.readFileSync(versionFile, 'utf-8'));
    if (typeof parsed?.version === 'string' && parsed.version.trim()) {
      return parsed.version.trim();
    }
  } catch {
    // ignore missing or invalid public/version.json
  }
  try {
    const pkgFile = path.resolve(process.cwd(), 'package.json');
    const parsed = JSON.parse(fs.readFileSync(pkgFile, 'utf-8'));
    if (typeof parsed?.version === 'string' && parsed.version.trim()) {
      return parsed.version.trim();
    }
  } catch {
    // ignore
  }
  return '5.1.6';
}

function resolveAppVersion(): string {
  const base = resolveBaseVersion();
  const commit = process.env.RENDER_GIT_COMMIT || process.env.VERCEL_GIT_COMMIT_SHA || '';
  if (commit) {
    return `${base}-${commit.slice(0, 7)}`;
  }
  const now = new Date();
  const stamp = [
    now.getUTCFullYear(),
    String(now.getUTCMonth() + 1).padStart(2, '0'),
    String(now.getUTCDate()).padStart(2, '0'),
    String(now.getUTCHours()).padStart(2, '0'),
    String(now.getUTCMinutes()).padStart(2, '0'),
  ].join('');
  return `${base}-${stamp}`;
}

function autoVersionPlugin(version: string): Plugin {
  let outDir = 'dist';
  return {
    name: 'auto-version-json',
    configResolved(config) {
      outDir = config.build.outDir || 'dist';
    },
    configureServer(server) {
      server.middlewares.use('/version.json', (_req, res) => {
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Cache-Control', 'no-store');
        res.end(JSON.stringify({ version }, null, 2));
      });
    },
    closeBundle() {
      const targetDir = path.resolve(process.cwd(), outDir);
      if (!fs.existsSync(targetDir)) {
        fs.mkdirSync(targetDir, { recursive: true });
      }
      fs.writeFileSync(
        path.join(targetDir, 'version.json'),
        JSON.stringify({ version }, null, 2) + '\n',
        'utf-8'
      );
    },
  };
}

const APP_VERSION = resolveAppVersion();

export default defineConfig({
  plugins: [react(), autoVersionPlugin(APP_VERSION)],
  define: {
    __APP_VERSION__: JSON.stringify(APP_VERSION),
  },
  optimizeDeps: {
    exclude: ['lucide-react'],
  },
});
