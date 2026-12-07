import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

// ── lifeline ──────────────────────────────────────────────────────
// In "play" mode (what Run Okeanos.bat starts), the page holds a server-sent
// events connection open to /__lifeline. When the last tab's connection
// drops, the server waits a moment — a page refresh reconnects within it —
// then exits, so the launcher's terminal window closes itself.
// A held-open connection rather than a polled heartbeat: browsers throttle
// timers in background tabs, and polling would shut the game down under you.
const GRACE_MS = 4000;

function lifeline() {
  let clients = 0;
  let timer = null;
  return {
    name: 'ocean-lifeline',
    apply: 'serve',
    configureServer(server) {
      if (server.config.mode !== 'play') return;
      server.middlewares.use('/__lifeline', (req, res) => {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
        });
        res.write(': connected\n\n');
        clients++;
        clearTimeout(timer);
        const ping = setInterval(() => res.write(': ping\n\n'), 25000);
        req.on('close', () => {
          clearInterval(ping);
          clients--;
          if (clients > 0) return;
          timer = setTimeout(() => {
            if (clients > 0) return;
            server.config.logger.info('\n  Game closed — shutting down.\n');
            process.exit(0);
          }, GRACE_MS);
        });
      });
    },
  };
}

// `npm run build` produces one self-contained dist/index.html — all the
// code inlined — that opens straight from disk or can be sent to someone.
export default defineConfig({
  plugins: [lifeline(), viteSingleFile()],
  build: { chunkSizeWarningLimit: 2000 },
});
