// Spanish: every area's strings, as one language the desktop loads on its own (`locale.ts`)
import type { Dictionary } from '../types';
import core from '../areas/core/es';
import shared from '../areas/shared/es';
import prefs from '../areas/prefs/es';
import cloud from '../areas/cloud/es';
import chat from '../areas/chat/es';
import shell from '../areas/shell/es';
import main from '../areas/main/es';

const strings: Dictionary = { ...core, ...shared, ...prefs, ...cloud, ...chat, ...shell, ...main };
export default strings;
