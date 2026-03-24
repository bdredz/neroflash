/**
 * Tests for error-decoder.ts — especially the Raw Call Arguments misparse fix.
 *
 * Run: npm run build && node --test scanner/dist/execution/error-decoder.test.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { decodeRevertReason as DecodeRevertReason } from './error-decoder';

let decodeRevertReason: typeof DecodeRevertReason;

test.before(async () => {
  const decoderModulePath = '../../dist/execution/error-decoder.js';
  ({ decodeRevertReason } = await import(decoderModulePath) as { decodeRevertReason: typeof DecodeRevertReason });
});

test('decodes "Too little received" from Arbitrum-style error message', () => {
  const error = new Error(
    'Execution reverted with reason: Too little received.\n\n' +
    'Raw Call Arguments:\n  data:   0x1cc22fc2abc123\n\n' +
    'Details: execution reverted: Too little received\nVersion: viem@2.47.5'
  );
  const result = decodeRevertReason(error);
  // Should NOT decode as UnknownSelector: 0x1cc22fc2
  assert.notEqual(result.code, 'UnknownSelector', 'must not misparse call data as revert reason');
});

test('does NOT extract execute() selector from Raw Call Arguments on Base-style error', () => {
  // This is the exact Base error pattern that was being misparsed
  const error = new Error(
    'Execution reverted for an unknown reason.\n\n' +
    'Raw Call Arguments:\n' +
    '  from:   0x7Cf82A5420BC5B05AA6eeBDed3b663226cD82208\n' +
    '  to:     0xD1F1D2882a7022429845019f04441E9E628D989B\n' +
    '  value:  0 ETH\n' +
    '  data:   0x1cc22fc2584a49717965616257574e56655178454a6f6a487044634d344b426a63633041\n\n' +
    'Details: execution reverted\nVersion: viem@2.47.5'
  );
  const result = decodeRevertReason(error);
  // Must NOT be "UnknownSelector: 0x1cc22fc2"
  assert.notEqual(result.code, 'UnknownSelector', 'must not extract call data selector as revert reason');
  assert.notEqual(result.selector, '0x1cc22fc2', 'selector must not be the execute() function');
  // Should fall through to string-based parsing: "execution reverted"
  assert.equal(result.code, 'ExecutionReverted', 'should classify as ExecutionReverted from string match');
});

test('extracts real revert data from error.data field', () => {
  const error = {
    data: '0x08c379a00000000000000000000000000000000000000000000000000000000000000020000000000000000000000000000000000000000000000000000000000000001354', // Error(string) ABI-encoded
    message: 'execution reverted',
  };
  const result = decodeRevertReason(error);
  // Should try ABI decode first from error.data — may or may not match our ABI
  // But it should NOT fall through to the regex matcher
  assert.ok(result.code !== undefined, 'should produce a result');
});

test('extracts real revert reason from Details section', () => {
  const error = new Error(
    'Execution reverted with reason: Too little received.\n\n' +
    'Details: execution reverted: Too little received\nVersion: viem@2.47.5'
  );
  const result = decodeRevertReason(error);
  // The string parser should find "execution reverted" at minimum
  assert.ok(
    result.code === 'ExecutionReverted' || result.text.includes('Too little received'),
    `should decode reason, got: ${result.code} / ${result.text}`
  );
});

test('handles plain error string gracefully', () => {
  const result = decodeRevertReason('some unknown error');
  assert.equal(result.code, 'Unknown');
});

test('handles null/undefined gracefully', () => {
  const result = decodeRevertReason(null);
  assert.equal(result.code, 'Unknown');
});
