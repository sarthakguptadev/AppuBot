// Dutch: every area's strings, as one language the desktop loads on its own (`locale.ts`)
import type { Dictionary } from '../types';
import core from '../areas/core/nl';
import shared from '../areas/shared/nl';
import prefs from '../areas/prefs/nl';
import cloud from '../areas/cloud/nl';
import chat from '../areas/chat/nl';
import shell from '../areas/shell/nl';
import main from '../areas/main/nl';

const strings: Dictionary = { ...core, ...shared, ...prefs, ...cloud, ...chat, ...shell, ...main };
export default strings;
