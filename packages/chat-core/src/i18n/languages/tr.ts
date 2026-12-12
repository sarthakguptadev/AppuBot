// Turkish: every area's strings, as one language the desktop loads on its own (`locale.ts`)
import type { Dictionary } from '../types';
import core from '../areas/core/tr';
import shared from '../areas/shared/tr';
import prefs from '../areas/prefs/tr';
import cloud from '../areas/cloud/tr';
import chat from '../areas/chat/tr';
import shell from '../areas/shell/tr';
import main from '../areas/main/tr';

const strings: Dictionary = { ...core, ...shared, ...prefs, ...cloud, ...chat, ...shell, ...main };
export default strings;
