import { describe, expect, test } from 'vitest';

import { isValidMemberId, isValidTime, isValidTimezone } from './validation';

describe('slack settings validation', () => {
  test('accepts only HH:mm times', () => {
    for (const value of ['00:00', '09:30', '23:59']) {
      expect(isValidTime(value)).toBe(true);
    }
    for (const value of ['', '9:30', '24:00', '12:60', '09:30:00']) {
      expect(isValidTime(value)).toBe(false);
    }
  });

  test('accepts member ids or empty values, not names', () => {
    expect(isValidMemberId('')).toBe(true);
    expect(isValidMemberId('U0123ABCD')).toBe(true);
    expect(isValidMemberId('@someone')).toBe(false);
    expect(isValidMemberId('U01234')).toBe(false);
  });

  test('accepts only known timezones', () => {
    expect(isValidTimezone('Asia/Kolkata')).toBe(true);
    expect(isValidTimezone('')).toBe(false);
    expect(isValidTimezone('Mars/Olympus')).toBe(false);
  });
});
