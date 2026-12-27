import { exec } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';

/** During `dev`, rebuilds src/sim.wasm and reloads the page when the Rust source changes. */
function rebuildWasm(): Plugin {
  return {
    name: 'rebuild-wasm',
    apply: 'serve',
    configureServer(server) {
      const { logger, root } = server.config;
      let running = false, again = false;
      const build = () => {
        if (running) { again = true; return; }
        running = true;
        logger.info('wasm: building…', { timestamp: true });
        const command = JSON.parse(readFileSync(`${root}/package.json`, 'utf8')).scripts['build:wasm'];
        exec(command, { cwd: root }, (error, _stdout, stderr) => {
          running = false;
          if (again) { again = false; build(); return; }
          if (error) {
            logger.error(`wasm: build failed\n${stderr}`, { timestamp: true });
            server.ws.send({ type: 'error', err: { message: stderr || error.message, stack: '', plugin: 'rebuild-wasm' } });
          } else {
            logger.info('wasm: built', { timestamp: true });
            server.ws.send({ type: 'full-reload' });
          }
        });
      };
      server.watcher.on('change', (file) => {
        if (/\/wasm\/(src\/.*\.rs|Cargo\.toml)$/.test(file.replaceAll('\\', '/'))) build();
      });
    },
  };
}

export default defineConfig({
  base: './', // also works below a path, as on GitHub Pages
  plugins: [rebuildWasm()],
  server: { watch: { ignored: ['**/wasm/target/**'] } },
});
