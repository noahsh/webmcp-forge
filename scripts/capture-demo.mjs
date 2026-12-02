import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { chromium } from 'playwright';
import { startDemoStore } from '../examples/demo-store/server.mjs';
import { startInspectorServer } from '../dist/index.js';

const execFileAsync = promisify(execFile);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

function stripAnsi(input) {
  return input.replace(/\u001B(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~])/g, '');
}

function escapeHtml(text) {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

async function startDemoStoreWithFallback(preferredPort = 3456) {
  try {
    return await startDemoStore(preferredPort);
  } catch (err) {
    if (err && typeof err === 'object' && 'code' in err && err.code === 'EADDRINUSE') {
      return await startDemoStore(0);
    }
    throw err;
  }
}

async function startInspectorWithFallback(packDir, preferredPort = 4173) {
  try {
    return await startInspectorServer({ packDir, port: preferredPort });
  } catch (err) {
    if (err && typeof err === 'object' && 'code' in err && err.code === 'EADDRINUSE') {
      return await startInspectorServer({ packDir, port: 0 });
    }
    throw err;
  }
}

function buildTerminalSceneHtml(commandLine, cliLines) {
  const escapedCmd = escapeHtml(commandLine);
  const linesJson = JSON.stringify(cliLines);

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>WebMCP Forge CLI Playback</title>
    <style>
      * { box-sizing: border-box; }
      body {
        margin: 0;
        min-height: 100vh;
        display: flex;
        align-items: center;
        justify-content: center;
        background: #ffffff;
        color: #111827;
        font-family: -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", sans-serif;
        padding: 36px;
      }
      .frame {
        width: 1120px;
        border: 1px solid #e5e7eb;
        border-radius: 12px;
        background: #ffffff;
        box-shadow: 0 20px 50px rgba(17, 24, 39, 0.08);
        overflow: hidden;
      }
      .titlebar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 14px 20px;
        background: #f9fafb;
        border-bottom: 1px solid #e5e7eb;
      }
      .titlebar-left {
        display: flex;
        align-items: center;
        gap: 10px;
      }
      .dots {
        display: flex;
        gap: 7px;
      }
      .dot {
        width: 10px;
        height: 10px;
        border-radius: 999px;
        background: #d1d5db;
      }
      .dot.blue { background: #2563eb; }
      .title {
        font-size: 13px;
        font-weight: 600;
        color: #111827;
        letter-spacing: -0.01em;
      }
      .badge {
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        font-size: 11px;
        font-weight: 600;
        color: #2563eb;
        background: #eff6ff;
        border: 1px solid #bfdbfe;
        border-radius: 999px;
        padding: 3px 10px;
      }
      .terminal {
        padding: 24px 28px;
        background: #ffffff;
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        font-size: 13.5px;
        line-height: 1.55;
        min-height: 540px;
        white-space: pre-wrap;
        word-break: break-word;
      }
      .cmd-line {
        display: flex;
        align-items: center;
        gap: 8px;
        margin-bottom: 12px;
        font-weight: 600;
        color: #111827;
      }
      .prompt { color: #2563eb; }
      .line {
        min-height: 1.4em;
        color: #374151;
      }
      .line.heading { color: #2563eb; font-weight: 700; }
      .line.section { color: #111827; font-weight: 700; }
      .line.success { color: #059669; font-weight: 700; }
      .line.divider { color: #9ca3af; }
      .cursor {
        display: inline-block;
        width: 8px;
        height: 15px;
        background: #2563eb;
        vertical-align: text-bottom;
        margin-left: 4px;
      }
    </style>
  </head>
  <body>
    <div class="frame">
      <div class="titlebar">
        <div class="titlebar-left">
          <div class="dots">
            <span class="dot blue"></span>
            <span class="dot"></span>
            <span class="dot"></span>
          </div>
          <span class="title">webmcp-forge — Zero-Config Web-to-MCP Compiler</span>
        </div>
        <span class="badge">Node 22 · Playwright · SkillGuard</span>
      </div>
      <div class="terminal">
        <div class="cmd-line"><span class="prompt">$</span><span>${escapedCmd}</span></div>
        <div id="output"></div>
        <span id="cursor" class="cursor"></span>
      </div>
    </div>
    <script>
      const lines = ${linesJson};
      const container = document.getElementById('output');
      const cursor = document.getElementById('cursor');

      function classify(text) {
        const t = text.trim();
        if (t.startsWith('WEBMCP FORGE')) return 'line heading';
        if (t.startsWith('Net Reduction:') || t.includes('0 Prompt Injections') || t.includes('Verified Clean')) return 'line success';
        if (t.startsWith('TOKEN SAVINGS RECEIPT') || t.startsWith('SKILLGUARD SECURITY') || t.startsWith('GENERATED ARTIFACTS') || t.startsWith('NEXT COMMANDS')) return 'line section';
        if (t.startsWith('──')) return 'line divider';
        return 'line';
      }

      window.__playbackDone = false;
      const intervalMs = Math.max(45, Math.floor(2400 / Math.max(lines.length, 1)));
      let idx = 0;

      const timer = setInterval(() => {
        if (idx >= lines.length) {
          clearInterval(timer);
          cursor.style.display = 'none';
          window.__playbackDone = true;
          return;
        }
        const div = document.createElement('div');
        div.className = classify(lines[idx]);
        div.textContent = lines[idx] === '' ? ' ' : lines[idx];
        container.appendChild(div);
        idx += 1;
      }, intervalMs);
    </script>
  </body>
</html>`;
}

async function run() {
  const assetsDir = path.join(ROOT_DIR, 'assets');
  const packDir = path.join(ROOT_DIR, 'agent-pack');
  const tmpDir = path.join(ROOT_DIR, '.tmp');
  const tmpVideoDir = path.join(tmpDir, 'video');
  const cliPath = path.join(ROOT_DIR, 'dist', 'cli.js');

  await fs.mkdir(assetsDir, { recursive: true });
  await fs.rm(tmpDir, { recursive: true, force: true });
  await fs.mkdir(tmpVideoDir, { recursive: true });

  let demoStore = null;
  let inspector = null;
  let browser = null;

  try {
    console.log('1/5 Starting Atelier Hardware demo store...');
    demoStore = await startDemoStoreWithFallback(3456);
    console.log(`    Demo store listening at ${demoStore.url}`);

    console.log('2/5 Running real `node dist/cli.js scan`...');
    const { stdout: rawCliOutput } = await execFileAsync(
      process.execPath,
      [cliPath, 'scan', demoStore.url, '--out', packDir],
      {
        cwd: ROOT_DIR,
        encoding: 'utf8',
        env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1' },
      }
    );
    const cleanCliOutput = stripAnsi(rawCliOutput).trimEnd();
    const cliLines = cleanCliOutput.split(/\r?\n/);
    console.log(cleanCliOutput);

    console.log('3/5 Starting Visual Inspector server...');
    inspector = await startInspectorWithFallback(packDir, 4173);
    console.log(`    Inspector listening at ${inspector.url}`);

    browser = await chromium.launch({ headless: true });

    console.log('4/5 Capturing high-DPI inspector screenshot (assets/inspector.png)...');
    const screenshotContext = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 2,
    });
    const shotPage = await screenshotContext.newPage();
    await shotPage.goto(inspector.url, { waitUntil: 'networkidle' });
    await shotPage.locator('[data-testid="test-tool-live-btn"]').waitFor({ state: 'visible' });
    await shotPage.waitForTimeout(450);

    await shotPage.locator('[data-testid="test-tool-live-btn"]').click();
    await shotPage.locator('[data-testid="tool-execution-output"] pre').waitFor({
      state: 'visible',
      timeout: 30000,
    });
    await shotPage.waitForTimeout(350);

    const inspectorPngPath = path.join(assetsDir, 'inspector.png');
    await shotPage.screenshot({ path: inspectorPngPath });
    await screenshotContext.close();
    console.log(`    Saved ${inspectorPngPath}`);

    console.log('5/5 Recording multi-scene walkthrough video...');
    const videoContext = await browser.newContext({
      viewport: { width: 1280, height: 760 },
      recordVideo: {
        dir: tmpVideoDir,
        size: { width: 1280, height: 760 },
      },
    });
    const videoPage = await videoContext.newPage();

    // Scene 1 (~3.5s): Real captured CLI playback
    const terminalHtml = buildTerminalSceneHtml(
      `npx webmcp-forge scan ${demoStore.url} --ui`,
      cliLines
    );
    await videoPage.setContent(terminalHtml, { waitUntil: 'load' });
    await videoPage.waitForFunction(() => window.__playbackDone === true, null, {
      timeout: 15000,
    });
    await videoPage.waitForTimeout(1000);

    // Scene 2 (~4s): Live inspector graph + Test Tool Live
    await videoPage.goto(inspector.url, { waitUntil: 'networkidle' });
    await videoPage.locator('[data-testid="test-tool-live-btn"]').waitFor({ state: 'visible' });
    await videoPage.waitForTimeout(800);
    await videoPage.locator('[data-testid="test-tool-live-btn"]').click();
    await videoPage.locator('[data-testid="tool-execution-output"] pre').waitFor({
      state: 'visible',
      timeout: 30000,
    });
    await videoPage.waitForTimeout(1600);

    // Scene 3 (~2.5s): Token Calculator tab
    await videoPage.getByRole('tab', { name: 'Token Calculator' }).click();
    await videoPage.waitForTimeout(2500);

    // Scene 4 (~2.5s): SkillGuard Audit tab
    await videoPage.getByRole('tab', { name: 'SkillGuard Audit' }).click();
    await videoPage.waitForTimeout(2500);

    await videoContext.close();

    const recordedFiles = await fs.readdir(tmpVideoDir);
    const webmFile = recordedFiles.find((file) => file.endsWith('.webm'));
    if (!webmFile) {
      throw new Error('Playwright did not produce a .webm video recording.');
    }

    const webmPath = path.join(tmpVideoDir, webmFile);
    const palettePath = path.join(tmpDir, 'palette.png');
    const demoGifPath = path.join(assetsDir, 'demo.gif');
    const demoWebpPath = path.join(assetsDir, 'demo.webp');

    console.log('    Encoding assets/demo.gif (two-pass Lanczos palettegen)...');
    execFileSync(
      'ffmpeg',
      [
        '-y',
        '-i',
        webmPath,
        '-vf',
        'fps=12,scale=1080:-1:flags=lanczos,palettegen=stats_mode=diff',
        palettePath,
      ],
      { stdio: 'pipe' }
    );
    execFileSync(
      'ffmpeg',
      [
        '-y',
        '-i',
        webmPath,
        '-i',
        palettePath,
        '-lavfi',
        'fps=12,scale=1080:-1:flags=lanczos[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle',
        demoGifPath,
      ],
      { stdio: 'pipe' }
    );

    console.log('    Encoding assets/demo.webp...');
    execFileSync(
      'ffmpeg',
      [
        '-y',
        '-i',
        webmPath,
        '-vcodec',
        'libwebp',
        '-loop',
        '0',
        '-preset',
        'default',
        '-an',
        '-vf',
        'fps=12,scale=1080:-1:flags=lanczos',
        demoWebpPath,
      ],
      { stdio: 'pipe' }
    );

    console.log(`    Saved ${demoGifPath} and ${demoWebpPath}`);
  } finally {
    if (browser) {
      await browser.close().catch(() => undefined);
    }
    if (inspector) {
      await inspector.close().catch(() => undefined);
    }
    if (demoStore) {
      await demoStore.close().catch(() => undefined);
    }
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
