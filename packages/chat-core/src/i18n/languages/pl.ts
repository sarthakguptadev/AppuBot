// Polish: every area's strings, as one language the desktop loads on its own (`locale.ts`)
import type { Dictionary } from '../types';
import core from '../areas/core/pl';
import shared from '../areas/shared/pl';
import prefs from '../areas/prefs/pl';
import cloud from '../areas/cloud/pl';
import chat from '../areas/chat/pl';
import shell from '../areas/shell/pl';
import main from '../areas/main/pl';

const strings: Dictionary = { ...core, ...shared, ...prefs, ...cloud, ...chat, ...shell, ...main };
export default strings;
