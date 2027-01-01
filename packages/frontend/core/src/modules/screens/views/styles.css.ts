import { cssVar } from '@toeverything/theme';
import { cssVarV2 } from '@toeverything/theme/v2';
import { style } from '@vanilla-extract/css';

const border = `1px solid ${cssVarV2('layer/insideBorder/border')}`;
const accent = cssVarV2('button/primary');
const narrow = '(max-width: 720px)';

export const modal = style({ display: 'flex', flexDirection: 'column' });
export const secondary = style({
  margin: 0,
  fontSize: cssVar('fontXs'),
  color: cssVarV2('text/secondary'),
});
export const message = style({
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 12,
  padding: 32,
  textAlign: 'center',
  color: cssVarV2('text/secondary'),
});

// Picker

export const picker = style({
  display: 'flex',
  flexDirection: 'column',
  flex: 1,
  minHeight: 0,
  gap: 12,
  paddingTop: 12,
});
export const top = style({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: 12,
});
export const searchIcon = style({
  marginLeft: 8,
  fontSize: 18,
  color: cssVarV2('icon/primary'),
});
export const columns = style({
  display: 'flex',
  flex: 1,
  minHeight: 0,
  gap: 16,
  '@media': { [narrow]: { flexDirection: 'column' } },
});
export const areas = style({
  display: 'flex',
  flexDirection: 'column',
  flexShrink: 0,
  width: 210,
  overflowY: 'auto',
  '@media': { [narrow]: { width: '100%', maxHeight: 130 } },
});
export const area = style({
  display: 'flex',
  flexShrink: 0,
  justifyContent: 'space-between',
  gap: 8,
  padding: '6px 8px',
  border: 'none',
  borderRadius: 4,
  background: 'transparent',
  color: cssVarV2('text/primary'),
  fontSize: cssVar('fontSm'),
  textAlign: 'left',
  cursor: 'pointer',
  selectors: {
    '&:hover, &[aria-pressed="true"]': {
      background: cssVarV2('layer/background/hoverOverlay'),
    },
    '&[aria-pressed="true"]': { fontWeight: 600 },
  },
});
export const results = style({ flex: 1, minHeight: 0, overflowY: 'auto' });
export const group = style({ paddingBottom: 20 });
export const groupName = style({
  position: 'sticky',
  top: 0,
  zIndex: 1,
  margin: 0,
  padding: '4px 0 8px',
  fontSize: cssVar('fontSm'),
  fontWeight: 600,
  background: cssVarV2('layer/background/overlayPanel'),
});
export const grid = style({
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fill, minmax(132px, 1fr))',
  gap: 12,
});
export const tile = style({
  display: 'flex',
  flexDirection: 'column',
  gap: 6,
  minWidth: 0,
  padding: 6,
  border,
  borderRadius: 8,
  background: 'transparent',
  color: cssVarV2('text/primary'),
  textAlign: 'left',
  cursor: 'pointer',
  selectors: {
    '&:hover': { background: cssVarV2('layer/background/hoverOverlay') },
    '&[aria-pressed="true"]': {
      borderColor: accent,
      boxShadow: `0 0 0 1px ${accent}`,
    },
  },
});
export const tilePicture = style({
  position: 'relative',
  display: 'block',
  height: 220,
  overflow: 'hidden',
  borderRadius: 4,
  background: cssVarV2('layer/background/secondary'),
});
export const tileImage = style({
  width: '100%',
  height: '100%',
  objectFit: 'contain',
  objectPosition: 'top',
});
export const check = style({
  position: 'absolute',
  top: 6,
  right: 6,
  fontSize: 24,
  color: accent,
  borderRadius: '50%',
  background: cssVarV2('layer/background/primary'),
});
export const tileTitle = style({
  fontSize: cssVar('fontXs'),
  lineHeight: '16px',
  overflowWrap: 'anywhere',
});
export const footer = style({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'flex-end',
  gap: 8,
});

export const count = style({ marginRight: 'auto' });

// Viewer

export const viewer = style({
  display: 'flex',
  flex: 1,
  minHeight: 0,
  gap: 24,
  paddingTop: 12,
  '@media': { [narrow]: { flexDirection: 'column', overflowY: 'auto' } },
});
export const pictures = style({
  display: 'flex',
  flex: 1,
  justifyContent: 'center',
  alignItems: 'flex-start',
  gap: 24,
  minWidth: 0,
  overflowY: 'auto',
  '@media': { [narrow]: { flex: 'none' } },
});
export const figure = style({
  flex: '0 1 380px',
  minWidth: 0,
  margin: 0,
});
export const caption = style({
  paddingBottom: 6,
  fontSize: cssVar('fontXs'),
  color: cssVarV2('text/secondary'),
});
export const pinArea = style({
  display: 'block',
  width: '100%',
  padding: 0,
  border: 'none',
  background: 'transparent',
  cursor: 'crosshair',
});
export const canvas = style({ position: 'relative', display: 'block' });
export const picture = style({
  display: 'block',
  width: '100%',
  height: 'auto',
  outline: border,
  borderRadius: 4,
});
const number = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: 24,
  height: 24,
  borderRadius: '50%',
  fontSize: 12,
  fontWeight: 600,
  color: '#fff',
  // The same on light and dark screens.
  background: '#d92d20',
} as const;
export const pin = style({
  ...number,
  position: 'absolute',
  transform: 'translate(-50%, -50%)',
  border: '2px solid #fff',
  boxSizing: 'border-box',
  boxShadow: '0 1px 4px rgba(0, 0, 0, 0.4)',
});
export const pinNumber = style({ ...number, flexShrink: 0 });
export const side = style({
  display: 'flex',
  flexDirection: 'column',
  flexShrink: 0,
  width: 280,
  gap: 16,
  fontSize: cssVar('fontSm'),
  '@media': { [narrow]: { width: '100%' } },
});
export const nameRow = style({
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  overflowWrap: 'anywhere',
});
export const note = style({
  margin: 0,
  padding: 12,
  borderRadius: 8,
  background: cssVarV2('layer/background/secondary'),
});
export const noteText = style({ margin: '0 0 8px' });
export const pins = style({ flex: 1, minHeight: 0, overflowY: 'auto' });
export const pinList = style({
  display: 'flex',
  flexDirection: 'column',
  gap: 8,
  margin: '8px 0 0',
  padding: 0,
  listStyle: 'none',
});
export const pinRow = style({
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  overflowWrap: 'anywhere',
});
export const sideFooter = style({
  display: 'flex',
  justifyContent: 'flex-end',
  gap: 8,
});
