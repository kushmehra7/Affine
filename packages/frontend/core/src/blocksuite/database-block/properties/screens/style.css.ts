import { cssVar } from '@toeverything/theme';
import { cssVarV2 } from '@toeverything/theme/v2';
import { style } from '@vanilla-extract/css';

export const row = style({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: 8,
  width: '100%',
  minHeight: 22,
  overflow: 'hidden',
});
const thumb = {
  position: 'relative',
  display: 'block',
  flexShrink: 0,
  padding: 0,
  overflow: 'hidden',
  border: `1px solid ${cssVarV2('layer/insideBorder/border')}`,
  borderRadius: 4,
  background: cssVarV2('layer/background/secondary'),
  cursor: 'pointer',
} as const;
export const small = style({ ...thumb, width: 40, height: 56 });
export const tiny = style({ ...thumb, width: 22, height: 22 });
export const image = style({
  display: 'block',
  width: '100%',
  height: '100%',
  objectFit: 'cover',
  objectPosition: 'top',
});
export const text = style({
  flex: 1,
  minWidth: 0,
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
  fontSize: cssVar('fontSm'),
});
export const secondary = style({
  fontSize: cssVar('fontXs'),
  color: cssVarV2('text/secondary'),
});
export const large = style({
  display: 'flex',
  flexDirection: 'column',
  gap: 4,
  width: 104,
  padding: 0,
  border: 'none',
  background: 'transparent',
  color: cssVarV2('text/primary'),
  textAlign: 'left',
  cursor: 'pointer',
});
export const largePicture = style({
  ...thumb,
  width: '100%',
  height: 168,
  boxSizing: 'border-box',
});
export const largeTitle = style({
  fontSize: cssVar('fontXs'),
  lineHeight: '16px',
  overflowWrap: 'anywhere',
});
export const badge = style({
  position: 'absolute',
  right: 4,
  bottom: 4,
  padding: '0 6px',
  borderRadius: 8,
  fontSize: 11,
  lineHeight: '16px',
  color: '#fff',
  background: '#d92d20',
});
export const changed = style({
  position: 'absolute',
  left: 0,
  right: 0,
  top: 0,
  padding: '1px 4px',
  fontSize: 11,
  lineHeight: '16px',
  color: '#fff',
  background: 'rgba(0, 0, 0, 0.7)',
});
export const reminder = style({
  fontSize: cssVar('fontXs'),
  lineHeight: '22px',
  color: cssVarV2('status/error'),
});
export const add = style({
  fontSize: cssVar('fontXs'),
  lineHeight: '22px',
  color: cssVarV2('text/secondary'),
});
