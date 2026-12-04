'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { logLine_, errorMessage_ } = require('../src/Logging.js');

test('logLine_: console.log に 1 回だけ同じ文字列を出力する', () => {
  const original = console.log;
  const calls = [];
  console.log = (...args) => calls.push(args);
  try {
    logLine_('✅ [テスト] 行');
  } finally {
    console.log = original;
  }
  assert.deepEqual(calls, [['✅ [テスト] 行']]);
});

test('logLine_: console が無い環境でも例外を投げない', () => {
  const original = globalThis.console;
  globalThis.console = undefined;
  try {
    assert.doesNotThrow(() => logLine_('x'));
  } finally {
    globalThis.console = original;
  }
});

test('logLine_: Logger.log には出力しない', () => {
  const originalLog = console.log;
  const originalLogger = globalThis.Logger;
  const loggerCalls = [];
  globalThis.Logger = { log: (l) => loggerCalls.push(l) };
  console.log = () => {};
  try {
    logLine_('x');
  } finally {
    console.log = originalLog;
    if (originalLogger === undefined) delete globalThis.Logger;
    else globalThis.Logger = originalLogger;
  }
  assert.deepEqual(loggerCalls, []);
});

test('errorMessage_: Error は message、それ以外は文字列化する', () => {
  assert.equal(errorMessage_(new Error('boom')), 'boom');
  assert.equal(errorMessage_('plain'), 'plain');
  assert.equal(errorMessage_(42), '42');
  assert.equal(errorMessage_(null), 'null');
  assert.equal(errorMessage_(undefined), 'undefined');
  assert.equal(errorMessage_({ message: 123 }), '[object Object]');
});
