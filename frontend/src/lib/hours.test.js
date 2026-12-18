import { describe, expect, it } from 'vitest';
import { dropoffHoursText, time12 } from './hours';

describe('dropoffHoursText', () => {
  it('writes a run of days as a range', () => {
    expect(dropoffHoursText({ days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], from: '10:00', to: '18:00' }))
      .toBe('Monday to Saturday, 10 am to 6 pm');
  });

  it('lists days that are not a run', () => {
    expect(dropoffHoursText({ days: ['Mon', 'Wed', 'Fri'], from: '09:30', to: '13:00' }))
      .toBe('Monday, Wednesday and Friday, 9:30 am to 1 pm');
    expect(dropoffHoursText({ days: ['Sat', 'Sun'], from: '10:00', to: '16:00' })).toBe('Saturday and Sunday, 10 am to 4 pm');
    expect(dropoffHoursText({ days: ['Tue'], from: '10:00', to: '16:00' })).toBe('Tuesday, 10 am to 4 pm');
  });

  it('puts days in week order whatever order they were saved in', () => {
    expect(dropoffHoursText({ days: ['Fri', 'Mon', 'Tue', 'Wed', 'Thu'], from: '10:00', to: '18:00' }))
      .toBe('Monday to Friday, 10 am to 6 pm');
  });

  it('says every day when all seven are open', () => {
    expect(dropoffHoursText({ days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], from: '08:00', to: '20:00' }))
      .toBe('every day, 8 am to 8 pm');
  });

  it.each([
    ['no hours at all', undefined],
    ['null', null],
    ['no days', { days: [], from: '10:00', to: '18:00' }],
    ['days not a list', { days: 'Mon', from: '10:00', to: '18:00' }],
    ['no start', { days: ['Mon'], to: '18:00' }],
    ['no end', { days: ['Mon'], from: '10:00' }],
    ['unreadable time', { days: ['Mon'], from: 'morning', to: '18:00' }],
    ['impossible time', { days: ['Mon'], from: '25:00', to: '18:00' }],
    ['only unknown days', { days: ['Funday'], from: '10:00', to: '18:00' }],
  ])('gives nothing for %s', (_label, hours) => {
    expect(dropoffHoursText(hours)).toBeNull();
  });
});

describe('time12', () => {
  it('handles noon and midnight', () => {
    expect(time12('12:00')).toBe('12 pm');
    expect(time12('00:00')).toBe('12 am');
    expect(time12('00:15')).toBe('12:15 am');
  });
});
