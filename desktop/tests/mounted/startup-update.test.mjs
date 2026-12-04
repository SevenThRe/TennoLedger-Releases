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

console.log('PASS 3 mounted StartupUpdate recovery, rollback & retry scenarios');
