// Arabic: every area's strings, as one language the desktop loads on its own (`locale.ts`)
import type { Dictionary } from '../types';
import core from '../areas/core/ar';
import shared from '../areas/shared/ar';
import prefs from '../areas/prefs/ar';
import cloud from '../areas/cloud/ar';
import chat from '../areas/chat/ar';
import shell from '../areas/shell/ar';
import main from '../areas/main/ar';

const strings: Dictionary = { ...core, ...shared, ...prefs, ...cloud, ...chat, ...shell, ...main };
export default strings;
