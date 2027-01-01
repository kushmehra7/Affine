const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
const MEMBER_ID_PATTERN = /^[UW][A-Z0-9]{6,20}$/;

export const isValidTime = (value: string) => TIME_PATTERN.test(value);

// the member id is optional, so an empty value is valid
export const isValidMemberId = (value: string) =>
  !value || MEMBER_ID_PATTERN.test(value);

export const isValidTimezone = (value: string) => {
  if (!value) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return true;
  } catch {
    return false;
  }
};
