// Vietnamese: every area's strings, as one language the desktop loads on its own (`locale.ts`)
import type { Dictionary } from '../types';
import core from '../areas/core/vi';
import shared from '../areas/shared/vi';
import prefs from '../areas/prefs/vi';
import cloud from '../areas/cloud/vi';
import chat from '../areas/chat/vi';
import shell from '../areas/shell/vi';
import main from '../areas/main/vi';

const strings: Dictionary = { ...core, ...shared, ...prefs, ...cloud, ...chat, ...shell, ...main };
export default strings;
