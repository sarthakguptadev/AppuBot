// French: every area's strings, as one language the desktop loads on its own (`locale.ts`)
import type { Dictionary } from '../types';
import core from '../areas/core/fr';
import shared from '../areas/shared/fr';
import prefs from '../areas/prefs/fr';
import cloud from '../areas/cloud/fr';
import chat from '../areas/chat/fr';
import shell from '../areas/shell/fr';
import main from '../areas/main/fr';

const strings: Dictionary = { ...core, ...shared, ...prefs, ...cloud, ...chat, ...shell, ...main };
export default strings;
