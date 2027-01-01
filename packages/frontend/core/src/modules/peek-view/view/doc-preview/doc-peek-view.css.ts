import { cssVarV2 } from '@toeverything/theme/v2';
import { globalStyle, style } from '@vanilla-extract/css';

export const root = style({
  containerType: 'inline-size',
});

export const editor = style({
  vars: {
    '--affine-editor-side-padding': '96px',
  },
  minHeight: '100%',
});

globalStyle(`[data-full-width-layout="true"] ${editor}`, {
  vars: {
    '--affine-editor-width': '100%',
    '--affine-editor-side-padding': '72px',
  },
});

export const affineDocViewport = style({
  display: 'flex',
  flexDirection: 'column',
  userSelect: 'none',
  containerName: 'viewport',
  containerType: 'inline-size',
  background: cssVarV2('layer/background/primary'),
});

export const withCard = style({
  display: 'flex',
  width: '100%',
  height: '100%',
  '@media': {
    '(max-width: 900px)': { flexDirection: 'column' },
  },
});

export const cardDoc = style({
  position: 'relative',
  flex: '1 1 0',
  minWidth: 0,
  minHeight: 0,
});

export const cardActivity = style({
  flex: '0 0 360px',
  minHeight: 0,
  borderLeft: `1px solid ${cssVarV2('layer/insideBorder/border')}`,
  '@media': {
    '(max-width: 900px)': {
      flexBasis: '45%',
      borderLeft: 'none',
      borderTop: `1px solid ${cssVarV2('layer/insideBorder/border')}`,
    },
  },
});
