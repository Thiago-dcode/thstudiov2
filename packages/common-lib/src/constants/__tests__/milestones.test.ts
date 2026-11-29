import {
  MILESTONE_CLAIM_WINDOW_DAYS,
  MILESTONE_NAMES,
  milestoneKey,
  milestoneNameFromKey,
} from '../milestones';

describe('milestone keys (AC-4, AC-10, AC-12)', () => {
  it('AC-4: the claim window is 7 days', () => {
    expect(MILESTONE_CLAIM_WINDOW_DAYS).toBe(7);
  });

  it('AC-12: an unscoped key is the bare name', () => {
    expect(milestoneKey('sign_up')).toBe('sign_up');
    expect(milestoneKey('first_artwork_uploaded')).toBe('first_artwork_uploaded');
  });

  it('AC-10: a scoped key is name:scope', () => {
    expect(milestoneKey('subscription_started', 'sub_123')).toBe('subscription_started:sub_123');
  });

  it.each([...MILESTONE_NAMES])('AC-12: %s round-trips through its key', (name) => {
    expect(milestoneNameFromKey(milestoneKey(name))).toBe(name);
    expect(milestoneNameFromKey(milestoneKey(name, 'scope_1'))).toBe(name);
  });

  it('AC-12: subscription_started:<id> maps back to subscription_started', () => {
    expect(milestoneNameFromKey('subscription_started:sub_123')).toBe('subscription_started');
  });

  it('AC-12: an unknown key is null', () => {
    expect(milestoneNameFromKey('nope')).toBeNull();
    expect(milestoneNameFromKey('nope:sub_1')).toBeNull();
    expect(milestoneNameFromKey('')).toBeNull();
    expect(milestoneNameFromKey(':sub_1')).toBeNull();
    expect(milestoneNameFromKey('SIGN_UP')).toBeNull();
  });

  it('AC-12: a name that merely starts with a known name is unknown', () => {
    expect(milestoneNameFromKey('sign_up_extra')).toBeNull();
  });

  it('AC-12: inherited object keys are not milestones', () => {
    expect(milestoneNameFromKey('constructor')).toBeNull();
    expect(milestoneNameFromKey('toString')).toBeNull();
  });
});
