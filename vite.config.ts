import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import fs from 'fs'
import path from 'path'

const isGitHubPages = process.env.GITHUB_PAGES === 'true'
const pagesBase = '/Bridyam-Majesties---LoL/'

/** Rewrite absolute /images and /data paths so they work under the Pages subpath. */
function pagesPublicPathRewrite() {
  if (!isGitHubPages) return null

  const base = pagesBase.replace(/\/$/, '')
  return {
    name: 'pages-public-path-rewrite',
    enforce: 'pre' as const,
    transform(code: string, id: string) {
      if (id.includes('node_modules')) return null
      if (!/\.(tsx?|jsx?|scss|sass|css)$/.test(id)) return null

      const next = code
        .replaceAll('"/images/', `"${base}/images/`)
        .replaceAll("'/images/", `'${base}/images/`)
        .replaceAll('`/images/', `\`${base}/images/`)
        .replaceAll('"/data/', `"${base}/data/`)
        .replaceAll("'/data/", `'${base}/data/`)
        .replaceAll('`/data/', `\`${base}/data/`)
        .replaceAll('url(/images/', `url(${base}/images/`)
        .replaceAll("url('/images/", `url('${base}/images/`)
        .replaceAll('url("/images/', `url("${base}/images/`)

      return next === code ? null : next
    }
  }
}

// Plugin to save JSON files from the browser
function saveJsonPlugin() {
  return {
    name: 'save-json',
    configureServer(server: any) {
      server.middlewares.use('/api/save-favorites', async (req: any, res: any, next: any) => {
        if (req.method === 'POST') {
          let body = '';
          req.on('data', (chunk: any) => { body += chunk; });
          req.on('end', () => {
            try {
              const data = JSON.parse(body);
              const filePath = path.resolve(__dirname, 'public/data/essencer-favorites.json');
              fs.writeFileSync(filePath, JSON.stringify(data, null, 2));
              res.writeHead(200, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ success: true }));
            } catch (e) {
              res.writeHead(500, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ error: 'Failed to save' }));
            }
          });
        } else {
          next();
        }
      });

      server.middlewares.use('/api/save-rankeds', async (req: any, res: any, next: any) => {
        if (req.method === 'POST') {
          console.log('📥 Received request to save rankeds...');
          let body = '';
          req.on('data', (chunk: any) => { body += chunk; });
          req.on('end', () => {
            try {
              const data = JSON.parse(body);
              const filePath = path.resolve(__dirname, 'public/data/rankeds.json');
              fs.writeFileSync(filePath, JSON.stringify(data, null, 2));
              console.log('✅ Rankeds saved to:', filePath);
              res.writeHead(200, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ success: true }));
            } catch (e) {
              console.log('❌ Error saving rankeds:', e);
              res.writeHead(500, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ error: 'Failed to save' }));
            }
          });
        } else {
          next();
        }
      });

      server.middlewares.use('/api/save-masteries', async (req: any, res: any, next: any) => {
        if (req.method === 'POST') {
          console.log('📥 Received request to save masteries...');
          let body = '';
          req.on('data', (chunk: any) => { body += chunk; });
          req.on('end', () => {
            try {
              const incoming = JSON.parse(body);
              const filePath = path.resolve(__dirname, 'public/data/masteries.json');
              let existing: any[] = [];
              if (fs.existsSync(filePath)) {
                try {
                  const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
                  if (Array.isArray(parsed)) existing = parsed;
                } catch {
                  existing = [];
                }
              }

              const byAccount = new Map<number, { ranked_id: number; username: string; masteries: any[] }>();
              for (const entry of existing) {
                const rankedId = Number(entry?.ranked_id) || 0;
                if (!rankedId) continue;
                byAccount.set(rankedId, {
                  ranked_id: rankedId,
                  username: String(entry.username || ''),
                  masteries: Array.isArray(entry.masteries) ? entry.masteries : []
                });
              }

              const incomingList = Array.isArray(incoming) ? incoming : [];
              for (const entry of incomingList) {
                const rankedId = Number(entry?.ranked_id) || 0;
                if (!rankedId) continue;
                const current = byAccount.get(rankedId) || { ranked_id: rankedId, username: '', masteries: [] };
                if (entry.username) current.username = String(entry.username);
                const byChamp = new Map<number, any>();
                for (const mastery of current.masteries) {
                  const championId = Number(mastery?.champion_id) || 0;
                  if (championId) byChamp.set(championId, mastery);
                }
                for (const mastery of entry.masteries || []) {
                  const championId = Number(mastery?.champion_id) || 0;
                  if (!championId) continue;
                  byChamp.set(championId, {
                    champion_id: championId,
                    champion_level: Number(mastery.champion_level) || 0,
                    champion_points: Number(mastery.champion_points) || 0
                  });
                }
                current.masteries = [...byChamp.values()];
                byAccount.set(rankedId, current);
              }

              fs.writeFileSync(filePath, JSON.stringify([...byAccount.values()], null, 2));
              console.log('✅ Masteries merged into:', filePath);
              res.writeHead(200, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ success: true }));
            } catch (e) {
              console.log('❌ Error saving masteries:', e);
              res.writeHead(500, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ error: 'Failed to save' }));
            }
          });
        } else {
          next();
        }
      });

      server.middlewares.use('/api/save-account-skins', async (req: any, res: any, next: any) => {
        if (req.method === 'POST') {
          let body = '';
          req.on('data', (chunk: any) => { body += chunk; });
          req.on('end', () => {
            try {
              const data = JSON.parse(body);
              const filePath = path.resolve(__dirname, 'public/data/account-skins.json');
              fs.writeFileSync(filePath, `${JSON.stringify(data, null, 2)}\n`);
              res.writeHead(200, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ success: true }));
            } catch (e) {
              res.writeHead(500, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ error: 'Failed to save account skins' }));
            }
          });
        } else {
          next();
        }
      });
    }
  };
}

// https://vite.dev/config/
export default defineConfig({
  // Repo name must match for GitHub Pages project site:
  // https://gemdelle.github.io/Bridyam-Majesties---LoL/
  base: isGitHubPages ? pagesBase : '/',
  plugins: [pagesPublicPathRewrite(), react(), saveJsonPlugin()],
  css: {
    preprocessorOptions: {
      scss: {
        silenceDeprecations: ['legacy-js-api'],
        quietDeps: true
      }
    }
  },
  build: {
    outDir: 'dist',
    assetsDir: 'assets',
    sourcemap: false
  },
  publicDir: 'public',
  server: {
    port: 3000,
    host: true
  },
  preview: {
    port: 3000,
    host: true
  }
})
