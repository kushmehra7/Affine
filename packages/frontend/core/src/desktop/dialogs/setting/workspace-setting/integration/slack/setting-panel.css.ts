import { cssVar } from '@toeverything/theme';
import { cssVarV2 } from '@toeverything/theme/v2';
import { style } from '@vanilla-extract/css';

export const stack = style({
  display: 'flex',
  flexDirection: 'column',
  gap: 16,
});
export const field = style({
  width: 240,
});
export const fieldError = style({
  marginTop: 4,
  maxWidth: 240,
  fontSize: cssVar('fontXs'),
  lineHeight: '20px',
  color: cssVarV2('status/error'),
});
export const tokenActions = style({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  marginTop: 8,
});
export const saved = style({
  fontSize: cssVar('fontXs'),
  color: cssVarV2('text/secondary'),
});
export const actions = style({
  display: 'flex',
  justifyContent: 'flex-end',
  gap: 8,
  paddingTop: 8,
});
export const loadError = style({
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'flex-start',
  gap: 8,
});
export const people = style({
  display: 'flex',
  flexDirection: 'column',
  gap: 16,
  paddingTop: 16,
  borderTop: `0.5px solid ${cssVarV2('layer/insideBorder/border')}`,
});
export const sectionTitle = style({
  fontSize: cssVar('fontSm'),
  fontWeight: 600,
  color: cssVarV2('text/primary'),
});
export const peopleList = style({
  display: 'flex',
  flexDirection: 'column',
  gap: 12,
  margin: 0,
  padding: 0,
  listStyle: 'none',
});
export const person = style({
  display: 'flex',
  alignItems: 'center',
  gap: 12,
});
export const personMain = style({
  flex: 1,
  minWidth: 0,
});
const ellipsis = {
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
} as const;
export const personName = style({
  ...ellipsis,
  fontSize: cssVar('fontSm'),
  color: cssVarV2('text/primary'),
});
export const personMeta = style({
  ...ellipsis,
  fontSize: cssVar('fontXs'),
  color: cssVarV2('text/secondary'),
});
export const personMatch = style({
  ...ellipsis,
  maxWidth: '40%',
  flexShrink: 0,
  fontSize: cssVar('fontXs'),
  color: cssVarV2('text/secondary'),
});
export const days = style({
  display: 'flex',
  flexWrap: 'wrap',
  gap: '8px 12px',
  width: 240,
  fontSize: cssVar('fontXs'),
});
export const select = style({
  width: 240,
  height: 32,
  borderRadius: 8,
  border: `1px solid ${cssVarV2('layer/insideBorder/border')}`,
  padding: '0 10px',
  background: cssVarV2('layer/background/primary'),
  color: cssVarV2('text/primary'),
});
export const boardName = style({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: 8,
});
export const boardNameActions = style({
  display: 'flex',
  flexWrap: 'wrap',
  gap: 8,
});
