// Written by apps/desktop/scripts/make-chat-wallpapers.mjs: the colours each wallpaper is dithered into, darkest first.
export const WALLPAPER_INKS = {
  mountains: {
    dark: ['#10101f', '#201f37', '#292b52', '#473950', '#674e60', '#8a6677', '#a77a88'],
    light: ['#384a63', '#526278', '#778698', '#9da9b9', '#8db4db', '#adc7e1', '#cedae7'],
  },
  peaks: {
    dark: ['#060814', '#0e142f', '#1c2546', '#39446e', '#505e86', '#7682a6', '#ccd3e8'],
    light: ['#1f3a2c', '#546479', '#538bc9', '#8494ad', '#7ba8d7', '#a7c1de', '#f9fbfd'],
  },
  forest: {
    dark: ['#081115', '#172228', '#273540', '#374550', '#48575f', '#667981', '#798e97'],
    light: ['#18332a', '#243e35', '#314a42', '#4e655d', '#7b9088', '#adbdb8', '#c0cdc9'],
  },
  ocean: {
    dark: ['#181f3b', '#3a355b', '#574468', '#775676', '#a97580', '#dc9b80', '#f8c694'],
    light: ['#1a5a7d', '#4388ad', '#5d9cbd', '#78b0d7', '#93c1e2', '#b7d6ee', '#deedf8'],
  },
  dunes: {
    dark: ['#0d1e2a', '#182e3d', '#263e4b', '#2b4f60', '#687774', '#909485', '#eeebdc'],
    light: ['#b98b5a', '#7eadd3', '#c8a378', '#9dc2e0', '#eacfa2', '#bed7eb', '#e0e7e8'],
  },
  city: {
    dark: ['#0a0e1e', '#0f1327', '#171b35', '#2a273a', '#5b5142', '#9c865e', '#d9b97a'],
    light: ['#5a6982', '#6d829c', '#7389a4', '#8497af', '#8fa6bf', '#97b9d9', '#b2cae0'],
  },
  aurora: {
    dark: ['#03060a', '#07121c', '#102530', '#193c49', '#235a66', '#30848b', '#43ccc3'],
    light: ['#1f313c', '#627985', '#7c8c9a', '#7290c2', '#96a1ac', '#93b8d6', '#c0d4e8'],
  },
  hills: {
    dark: ['#0d1a1e', '#19282f', '#283856', '#3b4d71', '#516689', '#767c97', '#a09392'],
    light: ['#447e3f', '#699c63', '#86b181', '#76aee5', '#a2c69c', '#aacfef', '#f3f9fd'],
  },
} as const;
