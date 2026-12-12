// Japanese: every area's strings, as one language the desktop loads on its own (`locale.ts`)
import type { Dictionary } from '../types';
import core from '../areas/core/ja';
import shared from '../areas/shared/ja';
import prefs from '../areas/prefs/ja';
import cloud from '../areas/cloud/ja';
import chat from '../areas/chat/ja';
import shell from '../areas/shell/ja';
import main from '../areas/main/ja';

const strings: Dictionary = { ...core, ...shared, ...prefs, ...cloud, ...chat, ...shell, ...main };
export default strings;
