import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const require = createRequire(new URL('../../package.json', import.meta.url));
const { build } = require('esbuild');

const built = await build({
  stdin: {
    contents: `import React from 'react';
import { createRoot } from 'react-dom/client';
import StartupUpdate from './StartupUpdate';
createRoot(document.getElementById('root')).render(
  <StartupUpdate><main id="app-shell">TennoLedger Ready</main></StartupUpdate>
);`,
    resolveDir: fileURLToPath(new URL('../../src/', import.meta.url)),
    loader: 'tsx',
  },
  bundle: true,
  write: false,
  format: 'iife',
  jsx: 'automatic',
  plugins: [
    {
      name: 'css-stub',
      setup(b) {
        b.onResolve({ filter: /\.css$/ }, a => ({ path: a.path, namespace: 'css-stub' }));
        b.onLoad({ filter: /.*/, namespace: 'css-stub' }, () => ({ loader: 'js', contents: '' }));
      },
    },
    {
      name: 'startup-boundaries',
      setup(b) {
        b.onResolve(
          {
            filter:
              /^(\.\/api|\.\/applicationUpdate|\.\/clientDiagnostics|@tauri-apps\/api\/core|react-i18next)$/,
          },
          a => ({ path: a.path, namespace: 'mock' }),
        );
        b.onLoad({ filter: /.*/, namespace: 'mock' }, a => {
          if (a.path === './api') {
            return { loader: 'js', contents: 'export const native = true;' };
          }
          if (a.path === './applicationUpdate') {
            return {
              loader: 'js',
              contents: 'export const checkApplicationUpdate = (...args) => window.mockCheckUpdate(...args);',
            };
          }
          if (a.path === './clientDiagnostics') {
            return {
              loader: 'js',
              contents: 'export const reportClientFault = (...args) => window.faults.push(args);',
            };
          }
          if (a.path === 'react-i18next') {
            return {
              loader: 'js',
              contents: 'export const useTranslation = () => ({ i18n: { language: "en" } });',
            };
          }
          return {
            loader: 'js',
            contents: 'export const invoke = (...args) => window.mockInvoke(...args);',
          };
        });
      },
    },
  ],
});

const tick = () => new Promise(r => setTimeout(r, 30));

// Scenario 1: incremental_ready fails initially (e.g. ack.lock timeout) -> Retry re-invokes incremental_ready and succeeds
{
  const dom = new JSDOM('<div id="root"></div>', {
    url: 'http://localhost/',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
  });
  const w = dom.window;
  w.faults = [];
  const calls = [];
  let readyAttempts = 0;

  w.mockCheckUpdate = async () => null;
  w.mockInvoke = async command => {
    calls.push(command);
    if (command === 'incremental_ready') {
      readyAttempts += 1;
      if (readyAttempts === 1) {
        throw new Error('ack.lock busy timeout');
      }
      return undefined;
    }
    if (command === 'update_configuration') {
      return { configured: false, portable: false };
    }
    throw new Error(`Unexpected command: ${command}`);
  };

  w.eval(built.outputFiles[0].text);
  await tick();
  await tick();

  assert.ok(w.document.querySelector('#app-shell'), 'App children should stay visible on update error');
  const notice = w.document.querySelector('.startupUpdateNotice');
  assert.ok(notice, 'Error notice should render after incremental_ready failure');
  assert.deepEqual(calls, ['incremental_ready'], 'Must NOT call update_configuration before incremental_ready succeeds');

  const retryBtn = Array.from(notice.querySelectorAll('button')).find(
    b => b.textContent?.trim() === 'Retry',
  );
  assert.ok(retryBtn, 'Retry button should be present');
  retryBtn.click();
  await tick();
  await tick();

  assert.deepEqual(
    calls,
    ['incremental_ready', 'incremental_ready', 'update_configuration'],
    'Retry must re-call incremental_ready and then proceed to update_configuration',
  );
  assert.equal(
    w.document.querySelector('.startupUpdateNotice'),
    null,
    'Error notice must clear after retry succeeds',
  );
  dom.window.close();
  console.log('PASS StartupUpdate retries incremental_ready after initial error and recovers');
}

// Scenario 2: Once incremental_ready succeeds, a later update_configuration error retry does NOT re-call incremental_ready
{
  const dom = new JSDOM('<div id="root"></div>', {
    url: 'http://localhost/',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
  });
  const w = dom.window;
  w.faults = [];
  const calls = [];
  let configAttempts = 0;

  w.mockCheckUpdate = async () => null;
  w.mockInvoke = async command => {
    calls.push(command);
    if (command === 'incremental_ready') {
      return undefined;
    }
    if (command === 'update_configuration') {
      configAttempts += 1;
      if (configAttempts === 1) {
        throw new Error('temporary network error');
      }
      return { configured: false, portable: false };
    }
    throw new Error(`Unexpected command: ${command}`);
  };

  w.eval(built.outputFiles[0].text);
  await tick();
  await tick();

  const notice = w.document.querySelector('.startupUpdateNotice');
  assert.ok(notice, 'Notice should render when update_configuration fails');
  assert.deepEqual(calls, ['incremental_ready', 'update_configuration']);

  const retryBtn = Array.from(notice.querySelectorAll('button')).find(
    b => b.textContent?.trim() === 'Retry',
  );
  retryBtn.click();
  await tick();
  await tick();

  assert.deepEqual(
    calls,
    ['incremental_ready', 'update_configuration', 'update_configuration'],
    'Once incremental_ready succeeds, retry must not re-invoke incremental_ready',
  );
  assert.equal(w.document.querySelector('.startupUpdateNotice'), null);
  dom.window.close();
  console.log('PASS StartupUpdate caches readyAcknowledged after incremental_ready succeeds');
}

// Scenario 3: INC_UPDATE_ROLLED_BACK surfaces structured rollback message and lets user Continue without looping Retry
{
  const dom = new JSDOM('<div id="root"></div>', {
    url: 'http://localhost/',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
  });
  const w = dom.window;
  w.faults = [];
  const calls = [];

  w.mockCheckUpdate = async () => null;
  w.mockInvoke = async command => {
    calls.push(command);
    if (command === 'incremental_ready') {
      const err = new Error(
        'The previous update failed and was rolled back to the prior version. You may continue using the app and export diagnostics.',
      );
      err.backendErrorCode = 'INC_UPDATE_ROLLED_BACK';
      err.backendErrorParams = {};
      throw err;
    }
    throw new Error(`Unexpected command: ${command}`);
  };

  w.eval(built.outputFiles[0].text);
  await tick();
  await tick();

  assert.ok(w.document.querySelector('#app-shell'), 'App children must stay visible on rollback');
  const notice = w.document.querySelector('.startupUpdateNotice');
  assert.ok(notice, 'Rollback notice should render');
  const noticeText = notice.textContent ?? '';
  assert.ok(noticeText.includes('Previous update rolled back'), `Expected rollback heading, got: ${noticeText}`);
  assert.ok(noticeText.includes('rolled back to the prior version'), `Expected rollback detail, got: ${noticeText}`);
  assert.equal(noticeText.includes('cause unknown'), false, 'Rollback notice must not collapse to cause unknown');
  assert.equal(noticeText.includes('：'), false, 'EN rollback notice must not leak full-width Chinese colon');
  assert.ok(noticeText.includes('Installing update: '), `Expected localized EN separator, got: ${noticeText}`);

  const buttons = Array.from(notice.querySelectorAll('button'));
  const retryBtn = buttons.find(b => b.textContent?.trim() === 'Retry');
  assert.equal(retryBtn, undefined, 'Rollback notice must not render an infinite-loop Retry button');
  const continueBtn = buttons.find(b => b.textContent?.trim() === 'Continue');
  assert.ok(continueBtn, 'Rollback notice must render Continue button');

  continueBtn.click();
  await tick();
  await tick();

  assert.deepEqual(
    calls,
    ['incremental_ready'],
    'Acknowledging rollback must not re-invoke incremental_ready or update_configuration',
  );
  assert.equal(
    w.document.querySelector('.startupUpdateNotice'),
    null,
    'Rollback notice must dismiss cleanly after clicking Continue',
  );
  dom.window.close();
  console.log('PASS StartupUpdate surfaces INC_UPDATE_ROLLED_BACK and lets user Continue without Retry loop');
}

const helpBuilt = await build({
  stdin: {
    contents: `import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import StartupUpdate, { installApplicationUpdate } from './StartupUpdate';
import Help from './Help';
window.installApplicationUpdate = installApplicationUpdate;
function Harness() {
  const [showHelp, setShowHelp] = useState(true);
  window.unmountHelp = () => setShowHelp(false);
  return (
    <StartupUpdate>
      {showHelp ? <Help onNavigate={() => {}} /> : <main id="help-unmounted">Gone</main>}
    </StartupUpdate>
  );
}
createRoot(document.getElementById('root')).render(<Harness />);`,
    resolveDir: fileURLToPath(new URL('../../src/', import.meta.url)),
    loader: 'tsx',
  },
  bundle: true,
  write: false,
  format: 'iife',
  jsx: 'automatic',
  plugins: [
    {
      name: 'css-stub',
      setup(b) {
        b.onResolve({ filter: /\.css$/ }, a => ({ path: a.path, namespace: 'css-stub' }));
        b.onLoad({ filter: /.*/, namespace: 'css-stub' }, () => ({ loader: 'js', contents: '' }));
      },
    },
    {
      name: 'help-startup-boundaries',
      setup(b) {
        b.onResolve(
          {
            filter:
              /^(\.\/api|\.\/applicationUpdate|\.\/clientDiagnostics|\.\/DiagnosticTools|\.\/LocalGuide|\.\/ChangelogModal|\.\/Collector|\.\/collectorStatusModel|\.\/collectorSync|\.\/dataFreshness|\.\/MarketIcon|\.\/MotionProvider|\.\/motionModel|\.\/themeCatalog|\.\/useTheme|\.\/useMotionPreferences|\.\/i18n|\.\/escapeStack|\.\/useFocusTrap|@tauri-apps\/api\/core|@tauri-apps\/api\/app|react-i18next|motion\/react)$/,
          },
          a => ({ path: a.path, namespace: 'mock' }),
        );
        b.onLoad({ filter: /.*/, namespace: 'mock' }, a => {
          if (a.path === './api') return { loader: 'js', contents: 'export const native = true;' };
          if (a.path === './applicationUpdate') {
            return {
              loader: 'js',
              contents:
                'export const checkApplicationUpdate = (...args) => window.mockCheckUpdate(...args); export const checkUpdateNetwork = async () => ({ mirrors: [] });',
            };
          }
          if (a.path === './clientDiagnostics') {
            return {
              loader: 'js',
              contents: 'export const reportClientFault = (...args) => window.faults.push(args);',
            };
          }
          if (a.path === '@tauri-apps/api/core') {
            return { loader: 'js', contents: 'export const invoke = (...args) => window.mockInvoke(...args);' };
          }
          if (a.path === '@tauri-apps/api/app') {
            return { loader: 'js', contents: 'export const getVersion = async () => "0.1.26";' };
          }
          if (a.path === 'react-i18next') {
            return {
              loader: 'js',
              contents: 'export const useTranslation = () => ({ i18n: { language: window.mockLang || "zh-CN" } });',
            };
          }
          if (a.path === 'motion/react') {
            return {
              loader: 'js',
              resolveDir: fileURLToPath(new URL('../../src/', import.meta.url)),
              contents:
                'import React from "react"; export const AnimatePresence = ({ children }) => children; export const m = new Proxy({}, { get: (_t, tag) => ({ children, ...rest }) => React.createElement(tag, rest, children) });',
            };
          }
          if (a.path === './MotionProvider') {
            return {
              loader: 'js',
              contents:
                'export const useMotion = () => ({ tier: "full", reduced: false }); export const modalBackdropProps = () => ({}); export const modalPanelProps = () => ({}); export const TabPill = () => null;',
            };
          }
          if (a.path === './motionModel') {
            return { loader: 'js', contents: 'export const MOTION_EASE = { outExpo: [0.16, 1, 0.3, 1] };' };
          }
          if (a.path === './Collector') {
            return {
              loader: 'js',
              contents: 'export const useCollector = () => ({ status: { enabled: false, code: "idle", scanCode: "idle" }, setStatus: () => {} });',
            };
          }
          if (a.path === './collectorStatusModel') {
            return { loader: 'js', contents: 'export const collectorWorkerStatus = () => ({ degraded: false, label: "", hint: "" });' };
          }
          if (a.path === './collectorSync') {
            return { loader: 'js', contents: 'export const requestGameSync = async () => {};' };
          }
          if (a.path === './dataFreshness') {
            return { loader: 'js', contents: 'export const freshAccount = () => false;' };
          }
          if (a.path === './themeCatalog') {
            return { loader: 'js', contents: 'export const communityThemes = [];' };
          }
          if (a.path === './useTheme') {
            return { loader: 'js', contents: 'export const useTheme = () => [null, () => {}];' };
          }
          if (a.path === './useMotionPreferences') {
            return {
              loader: 'js',
              contents: 'export const useMotionPreferences = () => ({ preferences: { mode: "follow-theme" }, setMode: () => {} });',
            };
          }
          if (a.path === './i18n') {
            return { loader: 'js', contents: 'export const currentLanguagePreference = () => "auto";' };
          }
          if (a.path === './escapeStack') {
            return { loader: 'js', contents: 'export const useEscapeHandler = () => {};' };
          }
          if (a.path === './useFocusTrap') {
            return { loader: 'js', contents: 'export const useFocusTrap = () => {};' };
          }
          return { loader: 'js', contents: 'export default () => null;' };
        });
      },
    },
  ],
});

// Scenario 4 (zh-CN): Check for updates finds newer version -> button becomes 立即更新 -> clicking runs download -> update_prepare -> install without re-checking
{
  const dom = new JSDOM('<div id="root"></div>', {
    url: 'http://localhost/',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
  });
  const w = dom.window;
  w.mockLang = 'zh-CN';
  w.faults = [];
  const events = [];
  let checkCalls = 0;
  let closedCount = 0;
  let releaseDownload;
  const downloadGate = new Promise(resolve => {
    releaseDownload = resolve;
  });

  w.mockInvoke = async command => {
    events.push(`invoke:${command}`);
    if (command === 'incremental_ready') return undefined;
    if (command === 'update_configuration') return { configured: true, portable: false };
    if (command === 'update_prepare') return undefined;
    if (command === 'update_resume') return undefined;
    throw new Error(`Unexpected command: ${command}`);
  };
  w.mockCheckUpdate = async () => {
    checkCalls += 1;
    events.push(`check:${checkCalls}`);
    if (checkCalls === 1) return null;
    return {
      version: '0.1.27',
      download: async onEvent => {
        events.push('download:start');
        onEvent({ event: 'Started', data: { contentLength: 100 } });
        onEvent({ event: 'Progress', data: { chunkLength: 40 } });
        await downloadGate;
        onEvent({ event: 'Progress', data: { chunkLength: 60 } });
        onEvent({ event: 'Finished' });
        events.push('download:done');
      },
      install: async () => {
        events.push('install');
      },
      close: async () => {
        closedCount += 1;
        events.push('close');
      },
    };
  };

  w.eval(helpBuilt.outputFiles[0].text);
  await tick();
  await tick();

  const updateBtn = w.document.querySelector('.buttonUpdate');
  assert.ok(updateBtn, 'Update button must render in Help');
  assert.equal(updateBtn.textContent?.trim(), '检查更新');

  updateBtn.click();
  await tick();
  await tick();

  assert.equal(checkCalls, 2, 'Manual check should call checkApplicationUpdate once');
  assert.equal(closedCount, 0, 'Pending PackageUpdate handle must stay open until user clicks Update now');
  assert.equal(updateBtn.textContent?.trim(), '立即更新', 'Button must transform to 立即更新');
  const statusNode = w.document.querySelector('.aboutUpdateColumn > small[role="status"]');
  assert.equal(statusNode?.textContent?.trim(), '可用版本：0.1.27');

  updateBtn.click();
  await tick();

  const overlay = w.document.querySelector('.startupUpdate');
  assert.ok(overlay, 'Clicking 立即更新 must show StartupUpdate progress overlay');
  assert.ok(overlay.textContent?.includes('正在下载 0.1.27'), `Expected download text, got: ${overlay.textContent}`);
  assert.equal(checkCalls, 2, 'Clicking 立即更新 must reuse pending handle without re-checking');

  releaseDownload();
  await tick();
  await tick();

  assert.equal(checkCalls, 2, 'Install flow must not re-run checkApplicationUpdate');
  assert.equal(closedCount, 1, 'runUpdate must close the handed-off PackageUpdate handle once in finally');
  assert.deepEqual(
    events.slice(events.indexOf('download:start')),
    ['download:start', 'download:done', 'invoke:update_prepare', 'install', 'close'],
  );
  dom.window.close();
  console.log('PASS Help Check-for-updates -> 立即更新 reuses handle and runs shared StartupUpdate install flow');
}

// Scenario 5 (en): Update now failure calls update_resume, resets startup lock, and renders error notice with Retry
{
  const dom = new JSDOM('<div id="root"></div>', {
    url: 'http://localhost/',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
  });
  const w = dom.window;
  w.mockLang = 'en';
  w.faults = [];
  const events = [];
  let checkCalls = 0;

  w.mockInvoke = async command => {
    events.push(`invoke:${command}`);
    if (command === 'incremental_ready') return undefined;
    if (command === 'update_configuration') return { configured: true, portable: false };
    if (command === 'update_prepare') return undefined;
    if (command === 'update_resume') return undefined;
    throw new Error(`Unexpected command: ${command}`);
  };
  w.mockCheckUpdate = async () => {
    checkCalls += 1;
    if (checkCalls === 1) return null;
    if (checkCalls === 2) {
      return {
        version: '0.1.27',
        download: async onEvent => {
          events.push('download');
          onEvent({ event: 'Started', data: { contentLength: 50 } });
          onEvent({ event: 'Progress', data: { chunkLength: 50 } });
        },
        install: async () => {
          events.push('install:fail');
          throw new Error('installer exited unexpectedly');
        },
        close: async () => {
          events.push('close');
        },
      };
    }
    return null;
  };

  w.eval(helpBuilt.outputFiles[0].text);
  await tick();
  await tick();

  const updateBtn = w.document.querySelector('.buttonUpdate');
  assert.equal(updateBtn.textContent?.trim(), 'Check for updates');
  updateBtn.click();
  await tick();
  await tick();

  assert.equal(updateBtn.textContent?.trim(), 'Update now');
  const statusNode = w.document.querySelector('.aboutUpdateColumn > small[role="status"]');
  assert.equal(statusNode?.textContent?.trim(), 'Available version: 0.1.27');

  updateBtn.click();
  await tick();
  await tick();

  assert.ok(events.includes('invoke:update_prepare'));
  assert.ok(events.includes('invoke:update_resume'), 'Failed install must invoke update_resume');
  assert.ok(events.includes('close'), 'Failed install must close PackageUpdate handle');
  const notice = w.document.querySelector('.startupUpdateNotice');
  assert.ok(notice, 'Install error notice must appear');
  assert.equal(w.document.querySelector('.buttonUpdate')?.textContent?.trim(), 'Check for updates');

  const retryBtn = Array.from(notice.querySelectorAll('button')).find(
    b => b.textContent?.trim() === 'Retry',
  );
  assert.ok(retryBtn, 'Retry button should allow recovery after manual install failure');
  retryBtn.click();
  await tick();
  await tick();
  assert.equal(w.document.querySelector('.startupUpdateNotice'), null, 'Retry must clear error notice on recovery');
  dom.window.close();
  console.log('PASS Help Update now failure calls update_resume, surfaces notice, and supports Retry');
}

// Scenario 6: Unmounting Help before clicking Update now closes the unused PackageUpdate handle cleanly
{
  const dom = new JSDOM('<div id="root"></div>', {
    url: 'http://localhost/',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
  });
  const w = dom.window;
  w.mockLang = 'en';
  w.faults = [];
  let checkCalls = 0;
  let closedCount = 0;
  let downloadedCount = 0;

  w.mockInvoke = async command => {
    if (command === 'incremental_ready') return undefined;
    if (command === 'update_configuration') return { configured: true, portable: false };
    throw new Error(`Unexpected command: ${command}`);
  };
  w.mockCheckUpdate = async () => {
    checkCalls += 1;
    if (checkCalls === 1) return null;
    return {
      version: '0.1.27',
      download: async () => {
        downloadedCount += 1;
      },
      install: async () => {},
      close: async () => {
        closedCount += 1;
      },
    };
  };

  w.eval(helpBuilt.outputFiles[0].text);
  await tick();
  await tick();

  const updateBtn = w.document.querySelector('.buttonUpdate');
  updateBtn.click();
  await tick();
  await tick();

  assert.equal(updateBtn.textContent?.trim(), 'Update now');
  assert.equal(closedCount, 0);

  w.unmountHelp();
  await tick();

  assert.ok(w.document.querySelector('#help-unmounted'));
  assert.equal(closedCount, 1, 'Unmounting Help before Update now must close the unused PackageUpdate handle');
  assert.equal(downloadedCount, 0);
  dom.window.close();
  console.log('PASS Unmounting Help closes unused PackageUpdate handle cleanly');
}

// Scenario 7: Up-to-date check keeps button as Check for updates / 检查更新
for (const [lang, expectedBtn, expectedStatus] of [
  ['zh-CN', '检查更新', '已是最新版本'],
  ['en', 'Check for updates', 'Up to date'],
]) {
  const dom = new JSDOM('<div id="root"></div>', {
    url: 'http://localhost/',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
  });
  const w = dom.window;
  w.mockLang = lang;
  w.faults = [];
  w.mockInvoke = async command => {
    if (command === 'incremental_ready') return undefined;
    if (command === 'update_configuration') return { configured: true, portable: false };
    throw new Error(`Unexpected command: ${command}`);
  };
  w.mockCheckUpdate = async () => null;

  w.eval(helpBuilt.outputFiles[0].text);
  await tick();
  await tick();

  const updateBtn = w.document.querySelector('.buttonUpdate');
  assert.equal(updateBtn.textContent?.trim(), expectedBtn);
  updateBtn.click();
  await tick();
  await tick();

  assert.equal(updateBtn.textContent?.trim(), expectedBtn, `Up-to-date check (${lang}) must keep button label`);
  const statusNode = w.document.querySelector('.aboutUpdateColumn > small[role="status"]');
  assert.equal(statusNode?.textContent?.trim(), expectedStatus);
  dom.window.close();
  console.log(`PASS Up-to-date check (${lang}) keeps ${expectedBtn} and shows ${expectedStatus}`);
}

// Scenario 8: Dismissing a startup error banner then clicking Update now in Help un-skips and shows the progress overlay
{
  const dom = new JSDOM('<div id="root"></div>', {
    url: 'http://localhost/',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
  });
  const w = dom.window;
  w.mockLang = 'zh-CN';
  w.faults = [];
  let checkCalls = 0;
  let closedExtra = 0;
  let releaseDownload;
  const downloadGate = new Promise(resolve => {
    releaseDownload = resolve;
  });

  w.mockInvoke = async command => {
    if (command === 'incremental_ready') return undefined;
    if (command === 'update_configuration') return { configured: true, portable: false };
    if (command === 'update_prepare') return undefined;
    if (command === 'update_resume') return undefined;
    throw new Error(`Unexpected command: ${command}`);
  };
  w.mockCheckUpdate = async () => {
    checkCalls += 1;
    if (checkCalls === 1) throw new Error('temporary startup network failure');
    return {
      version: '0.1.27',
      download: async onEvent => {
        onEvent({ event: 'Started', data: { contentLength: 100 } });
        onEvent({ event: 'Progress', data: { chunkLength: 25 } });
        await downloadGate;
        onEvent({ event: 'Progress', data: { chunkLength: 75 } });
        onEvent({ event: 'Finished' });
      },
      install: async () => {},
      close: async () => {},
    };
  };

  w.eval(helpBuilt.outputFiles[0].text);
  await tick();
  await tick();

  const notice = w.document.querySelector('.startupUpdateNotice');
  assert.ok(notice, 'Initial startup error notice should render');
  const dismissBtn = notice.querySelector('button[aria-label="关闭更新提示"]');
  assert.ok(dismissBtn, 'Dismiss button should render');
  dismissBtn.click();
  await tick();
  assert.equal(w.document.querySelector('.startupUpdateNotice'), null, 'Error notice should hide after dismiss');

  const updateBtn = w.document.querySelector('.buttonUpdate');
  updateBtn.click();
  await tick();
  await tick();
  assert.equal(updateBtn.textContent?.trim(), '立即更新');

  updateBtn.click();
  await tick();
  const overlay = w.document.querySelector('.startupUpdate');
  assert.ok(overlay, 'Manual Update now must clear dismissed state and show progress overlay');
  assert.ok(overlay.textContent?.includes('正在下载 0.1.27'));

  // Concurrent installApplicationUpdate call while downloading must close extra handle and reuse in-flight run
  let extraDownloaded = 0;
  const concurrentPromise = w.installApplicationUpdate({
    version: '0.1.28',
    download: async () => {
      extraDownloaded += 1;
    },
    install: async () => {},
    close: async () => {
      closedExtra += 1;
    },
  });
  await tick();
  assert.equal(closedExtra, 1, 'Concurrent call must close redundant PackageUpdate handle');
  assert.equal(extraDownloaded, 0, 'Concurrent call must not start a second download');

  releaseDownload();
  await concurrentPromise;
  await tick();
  dom.window.close();
  console.log('PASS Dismissed startup notice un-skips on manual Update now and concurrent calls are guarded');
}

console.log('PASS 8 mounted StartupUpdate & Help update-now scenarios');
